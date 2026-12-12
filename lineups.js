// Стартові склади на матч через API-Football (api-sports.io).
//
// Чому другий API: football-data.org на безкоштовному тарифі не дає складів.
// Обмеження безкоштовного API-Football: 100 запитів на день і лише матчі
// за вчора / сьогодні / завтра. Для складів цього досить — клуби оголошують
// їх приблизно за годину до початку матчу.
//
// Матчі в двох API мають різні id, тому шукаємо "той самий" матч
// за часом початку, лігою і схожістю назв команд.

import { getTeamMatches } from './football.js';
import { getMeta, setMeta } from './db.js';

const API_URL = 'https://v3.football.api-sports.io';

// Наші ліги (коди football-data) → id ліг в API-Football
const LEAGUE_IDS = { PL: 39, PD: 140, BL1: 78, SA: 135, FL1: 61, CL: 2, UPL: 333, EL: 3, ECL: 848 };
const OUR_LEAGUES = new Set(Object.values(LEAGUE_IDS));

const cache = new Map();

// Лічильник запитів за день (ліміт безкоштовного тарифу — 100, скидається о 00:00 UTC).
// Зберігаємо на диску: інакше після кожного перезапуску (деплою) бот «забуває» витрачене
// і вичерпує справжній ліміт. Після кожної відповіді звіряємось із тим, що каже сам API
const DAILY_LIMIT = 100;
const LIMIT_TEXT = 'Ліміт запитів на склади вичерпано на сьогодні (100/день). Спробуй завтра.';
let usage = null;

export function budgetLeft() {
  const today = new Date().toISOString().slice(0, 10);
  usage ??= getMeta('apiFootballUsage') || { day: today, count: 0 };
  if (usage.day !== today) usage = { day: today, count: 0 };
  return Math.max(0, DAILY_LIMIT - usage.count);
}

function spend(count) {
  budgetLeft(); // новий день — з нуля
  usage.count = Math.min(DAILY_LIMIT, Math.max(usage.count, count));
  setMeta('apiFootballUsage', usage);
}

export const isLimitError = (error) => error?.message === LIMIT_TEXT;

async function request(path, cacheTime) {
  const cached = cache.get(path);
  if (cached && Date.now() - cached.time < cached.ttl) return cached.data;

  if (budgetLeft() <= 0) throw new Error(LIMIT_TEXT);
  spend(usage.count + 1);

  const response = await fetch(API_URL + path, {
    headers: { 'x-apisports-key': process.env.API_FOOTBALL_KEY },
    signal: AbortSignal.timeout(20000), // завислий запит не блокуватиме сповіщення
  });
  // Скільки запитів на сьогодні насправді лишилось — за даними самого API
  const remaining = Number(response.headers.get('x-ratelimit-requests-remaining'));
  if (response.headers.has('x-ratelimit-requests-remaining') && Number.isFinite(remaining)) spend(DAILY_LIMIT - remaining);
  if (!response.ok) throw new Error(`Помилка API складів: ${response.status}`);

  const data = await response.json();
  // API-Football повертає помилки всередині відповіді, а не статусом
  const errors = Object.values(data.errors || {});
  if (errors.length) {
    const text = String(errors[0]);
    if (/limit/i.test(text)) {
      spend(DAILY_LIMIT); // API каже, що ліміт вичерпано — до кінця доби більше не питаємо
      throw new Error(LIMIT_TEXT);
    }
    throw new Error(`API складів: ${text}`);
  }

  // ttl може залежати від даних (наприклад, порожній склад перевіряємо частіше)
  const ttl = typeof cacheTime === 'function' ? cacheTime(data) : cacheTime;
  cache.set(path, { data, time: Date.now(), ttl });
  return data;
}

// ---------- Пошук відповідного матчу ----------

const STOP_WORDS = new Set([
  'fc', 'cf', 'afc', 'ac', 'as', 'ssc', 'sc', 'sv', 'vfb', 'vfl', 'tsg', 'rc', 'ogc', 'osc', 'us', 'ss',
  'club', 'de', 'del', 'la', 'calcio', 'football', 'hotspur', 'and', '1', '04', '05', '1899', '1907', '1909',
]);

// "Club Atlético de Madrid" → ["atletico", "madrid"]
function tokens(name) {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // прибираємо наголоси: é → e, ü → u
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

// Наскільки назва команди з football-data схожа на назву з API-Football
function similarity(ourTeam, theirName) {
  // name/shortName у нас українською, тому порівнюємо англійські nameEn/shortNameEn
  const ours = new Set([ourTeam.name, ourTeam.shortName, ourTeam.nameEn, ourTeam.shortNameEn].flatMap((n) => tokens(n || '')));
  const theirs = tokens(theirName);
  let score = 0;
  for (const t of theirs) {
    if (ours.has(t)) score += 2;
    else if ([...ours].some((o) => o.startsWith(t) || t.startsWith(o))) score += 1; // man ↔ manchester
  }
  return score;
}

// Усі матчі за день (одним запитом). Кеш 15 хвилин
async function fixturesOnDate(isoDate) {
  const day = isoDate.slice(0, 10);
  const data = await request(`/fixtures?date=${day}`, 15 * 60 * 1000);
  return data.response.filter((f) => OUR_LEAGUES.has(f.league.id));
}

export const getFixturesOnDate = fixturesOnDate;

// Статистика кожного гравця в матчі: хвилини, голи, асисти, оцінка (лише за вчора/сьогодні).
// Зіграний матч не зміниться — кеш на добу
export async function getFixturePlayers(fixtureId) {
  checkKey();
  const data = await request(`/fixtures/players?fixture=${fixtureId}`, 24 * 60 * 60 * 1000);
  return data.response; // [{ team, players: [{ player, statistics: [...] }] }]
}

// ---------- 🔴 Live у реальному часі ----------
// football-data на безкоштовному тарифі віддає рахунок із запізненням, а тут — реальний
// рахунок і хвилина. Один запит повертає ВСІ live-матчі; кеш 1 хвилина.

const LIVE_RESERVE = 10; // якщо запитів лишилось менше — не витрачаємо їх на Live

export async function getLiveFixtures() {
  checkKey();
  if (budgetLeft() <= LIVE_RESERVE) throw new Error('Ліміт API-Football майже вичерпано');
  const data = await request('/fixtures?live=all', 60 * 1000);
  return data.response.filter((f) => OUR_LEAGUES.has(f.league.id));
}

// Спільні live-дані для сповіщень і каналу: щонайбільше один запит на `every` мс,
// хто б не питав. reserve — скільки запитів не чіпати (для команд користувачів).
// Повертає null, якщо свіжих даних немає (тоді працюємо з football-data)
let liveShared = { time: 0, fixtures: [] };
export async function recentLiveFixtures({ every = 3 * 60 * 1000, reserve = 25 } = {}) {
  if (!process.env.API_FOOTBALL_KEY) return null;
  if (Date.now() - liveShared.time >= every && budgetLeft() > reserve) {
    try {
      liveShared = { time: Date.now(), fixtures: await getLiveFixtures() };
    } catch (error) {
      liveShared = { time: Date.now(), fixtures: null }; // не повторюємо одразу
      // Вичерпаний ліміт — не збій: до півночі UTC працюємо з football-data (власник отримує одне попередження з owner.js)
      if (isLimitError(error)) console.log('Live з API-Football: ліміт на сьогодні вичерпано, працюю з football-data');
      else console.error('Live з API-Football недоступний:', error.message);
    }
  }
  return Date.now() - liveShared.time > every + 60 * 1000 ? null : liveShared.fixtures;
}

// Один матч за id (з подіями) — для фінального рахунку трансляції. Кеш 1 хвилина
export async function getFixtureById(fixtureId) {
  checkKey();
  const data = await request(`/fixtures?id=${fixtureId}`, 60 * 1000);
  return data.response[0] || null;
}

// Шукає серед наших матчів (з українськими назвами) той самий матч, що й у API-Football
export function matchForFixture(fixture, matches) {
  const kickoff = fixture.fixture.timestamp * 1000;
  let best = null;
  let bestScore = 0;
  for (const m of matches) {
    if (Math.abs(Date.parse(m.utcDate) - kickoff) > 2 * 60 * 60 * 1000) continue;
    const home = similarity(m.homeTeam, fixture.teams.home.name);
    const away = similarity(m.awayTeam, fixture.teams.away.name);
    if (home === 0 || away === 0) continue;
    if (home + away > bestScore) [best, bestScore] = [m, home + away];
  }
  return best;
}

export async function findFixture(match) {
  const kickoff = Date.parse(match.utcDate);
  const fixtures = await fixturesOnDate(match.utcDate);

  let best = null;
  let bestScore = 0;
  for (const f of fixtures) {
    // Час початку має збігатися (з запасом 2 години на випадок перенесення)
    if (Math.abs(f.fixture.timestamp * 1000 - kickoff) > 2 * 60 * 60 * 1000) continue;
    const home = similarity(match.homeTeam, f.teams.home.name);
    const away = similarity(match.awayTeam, f.teams.away.name);
    if (home === 0 || away === 0) continue;
    if (home + away > bestScore) {
      best = f;
      bestScore = home + away;
    }
  }
  return best;
}

// API-Football пише назви англійською — ставимо наші українські.
// Господарі/гості визначаємо за id команди в матчі API-Football
function withOurNames(items, fixture, match) {
  const names = {
    [fixture.teams.home.id]: match.homeTeam.shortName || match.homeTeam.name,
    [fixture.teams.away.id]: match.awayTeam.shortName || match.awayTeam.name,
  };
  return items.map((item) =>
    item.team && names[item.team.id] ? { ...item, team: { ...item.team, name: names[item.team.id] } } : item
  );
}

async function getLineups(fixtureId) {
  const data = await request(
    `/fixtures/lineups?fixture=${fixtureId}`,
    // Склад уже є — він не зміниться, кешуємо на 6 годин. Немає — перевіримо за 5 хвилин
    (d) => (d.response.length ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000)
  );
  return data.response;
}

// ---------- Головна функція ----------

const HOUR = 60 * 60 * 1000;

function checkKey() {
  if (!process.env.API_FOOTBALL_KEY) {
    throw new Error('Склади й деталі матчів не налаштовані: додай API_FOOTBALL_KEY у файл .env');
  }
}

const isLiveStatus = (m) => m.status === 'IN_PLAY' || m.status === 'PAUSED';

// Обирає "актуальний" матч команди:
// 1) той, що йде зараз; 2) той, що почнеться протягом 2 годин (тільки для складів);
// 3) зіграний за останні ~30 годин. Також повертає наступний матч для підказки.
async function pickTeamMatch(teamId, { includeSoon }) {
  const { results, upcoming } = await getTeamMatches(teamId);
  const now = Date.now();

  const live = upcoming.find(isLiveStatus);
  const soon = includeSoon && !live ? upcoming.find((m) => Date.parse(m.utcDate) - now < 2 * HOUR) : null;
  const recent = results.find((m) => now - Date.parse(m.utcDate) < 30 * HOUR);
  const next = upcoming.find((m) => !isLiveStatus(m)) || null;

  return { match: live || soon || recent || null, next, isLive: Boolean(live) };
}

export async function getTeamLineup(teamId) {
  checkKey();
  const { match, next, isLive } = await pickTeamMatch(teamId, { includeSoon: true });
  if (!match) return { match: null, next, lineups: [] };

  const fixture = await findFixture(match);
  if (!fixture) return { match, next, lineups: [], notFound: true };

  const lineups = withOurNames(await getLineups(fixture.fixture.id), fixture, match);
  return { match, next, lineups, isLive };
}

// Склад для конкретного матчу football-data (для сповіщень)
export async function getMatchLineups(match) {
  const fixture = await findFixture(match);
  return fixture ? withOurNames(await getLineups(fixture.fixture.id), fixture, match) : [];
}

// ---------- Склад української команди ----------
// football-data не має УПЛ, тому склад беремо з API-Football:
// 1 запит — усі клуби України (кеш на тиждень), 1 запит — склад (кеш на добу)

const POSITION_NAMES = { Goalkeeper: 'Goalkeeper', Defender: 'Defence', Midfielder: 'Midfield', Attacker: 'Offence' };

export async function getUplSquad(team) {
  if (!process.env.API_FOOTBALL_KEY) return [];
  const clubs = await request('/teams?country=Ukraine', 7 * 24 * HOUR);
  let best = null;
  let bestScore = 0;
  for (const { team: club } of clubs.response) {
    const score = similarity(team, club.name);
    if (score > bestScore) [best, bestScore] = [club, score];
  }
  if (!best) return [];

  const data = await request(`/players/squads?team=${best.id}`, 24 * HOUR);
  const players = data.response[0]?.players || [];
  return players.map((p) => ({
    name: p.name,
    position: POSITION_NAMES[p.position] || p.position,
    age: p.age,
    number: p.number,
  }));
}

// ---------- Деталі матчу: події і статистика ----------

// Події: голи, картки, заміни, VAR. Під час матчу кеш 1 хв, після — 6 год
async function getEvents(fixture, live) {
  const data = await request(`/fixtures/events?fixture=${fixture.fixture.id}`, live ? 60 * 1000 : 6 * HOUR);
  return data.response;
}

async function getStatistics(fixture, live) {
  const data = await request(`/fixtures/statistics?fixture=${fixture.fixture.id}`, live ? 60 * 1000 : 6 * HOUR);
  return data.response;
}

export async function getTeamDetails(teamId) {
  checkKey();
  const { match, next, isLive } = await pickTeamMatch(teamId, { includeSoon: false });
  if (!match) return { match: null, next };

  const fixture = await findFixture(match);
  if (!fixture) return { match, next, notFound: true };

  const [events, statistics] = await Promise.all([getEvents(fixture, isLive), getStatistics(fixture, isLive)]);
  return {
    match,
    next,
    isLive,
    fixture,
    events: withOurNames(events, fixture, match),
    statistics: withOurNames(statistics, fixture, match),
  };
}

// Усі події матчу + сам матч API-Football (для сповіщень і карток)
export async function getMatchEvents(match) {
  const fixture = await findFixture(match);
  if (!fixture) return { fixture: null, events: [] };
  return { fixture, events: withOurNames(await getEvents(fixture, true), fixture, match) };
}

// Сторінка матчу в Mini App: події, статистика, склади — лише те, що попросили.
// Під час матчу події кешуємо на 5 хв (а не 1), щоб перегляди не з'їли денний ліміт запитів
export async function getMatchDetails(match, { live = false, events = true, statistics = false, lineups = false } = {}) {
  checkKey();
  const fixture = await findFixture(match);
  if (!fixture) return null;
  const id = fixture.fixture.id;
  const [eventList, stats, lineup] = await Promise.all([
    events ? request(`/fixtures/events?fixture=${id}`, live ? 5 * 60 * 1000 : 6 * HOUR).then((d) => d.response) : [],
    statistics ? getStatistics(fixture, false) : [],
    lineups ? getLineups(id) : [],
  ]);
  return {
    fixture,
    events: withOurNames(eventList, fixture, match),
    statistics: withOurNames(stats, fixture, match),
    lineups: withOurNames(lineup, fixture, match),
  };
}

// Голи матчу (для сповіщень "хто забив")
export async function getGoals(match) {
  const { events } = await getMatchEvents(match);
  return events.filter((e) => e.type === 'Goal' && e.detail !== 'Missed Penalty');
}
