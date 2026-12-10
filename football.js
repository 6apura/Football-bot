// Робота з API football-data.org (безкоштовний тариф: 10 запитів на хвилину).
// УПЛ, Ліга Європи та Ліга конференцій приходять з іншого джерела (sportsdb.js),
// але назовні всі функції виглядають однаково — боту не треба знати, звідки дані.

import * as sdb from './sportsdb.js';
import { getUplSquad, getLiveFixtures, matchForFixture } from './lineups.js';
import { localizeTeams } from './teamNames.js';

const API_URL = 'https://api.football-data.org/v4';

// Ліги, доступні на безкоштовному тарифі
export const LEAGUES = {
  PL: "🏴 Англія — Прем'єр-ліга",
  PD: '🇪🇸 Іспанія — Ла Ліга',
  BL1: '🇩🇪 Німеччина — Бундесліга',
  SA: '🇮🇹 Італія — Серія A',
  FL1: '🇫🇷 Франція — Ліга 1',
  CL: '🏆 Ліга чемпіонів',
  EL: '🟠 Ліга Європи',
  ECL: '🟢 Ліга конференцій',
  UPL: '🇺🇦 Україна — УПЛ',
};

const isSdb = (code) => sdb.isSportsDbCode(code);

// TheSportsDB має чергу запитів і ліміт (інколи чекає по хвилині). Щоб через нього не
// запізнювались сповіщення з топ-ліг: чекаємо щонайбільше 5 с, далі беремо вже завантажене,
// а свіже довантажиться у фоні до наступної перевірки
async function sdbQuick(fn, peek, ms = 5000) {
  const fresh = sdbOrEmpty(fn);
  const result = await Promise.race([fresh, sleep(ms).then(() => null)]);
  return result ?? peek();
}

// Якщо друге джерело тимчасово недоступне — показуємо решту, а не помилку
async function sdbOrEmpty(fn) {
  try {
    return await fn();
  } catch (error) {
    console.error('TheSportsDB недоступний:', error.message);
    return [];
  }
}

const byDate = (a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate);

// Об'єднує матчі з двох джерел (для клубів, що грають і там, і там)
function mergeTeamMatches(a, b) {
  return {
    results: [...a.results, ...b.results].sort(byDate).reverse().slice(0, 5),
    upcoming: [...a.upcoming, ...b.upcoming].sort(byDate).slice(0, 5),
  };
}

// Простий кеш: однакові запити протягом хвилини беремо з пам'яті,
// щоб не впертися в ліміт API
const cache = new Map();
const CACHE_TIME = 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(path, cacheTime = CACHE_TIME, retry = true) {
  const cached = cache.get(path);
  if (cached && Date.now() - cached.time < cacheTime) {
    return cached.data;
  }

  // Зазвичай відповідь приходить за 1–2 с. Завис чи обірвався зв'язок — одразу пробуємо ще раз
  const load = () =>
    fetch(API_URL + path, {
      headers: { 'X-Auth-Token': process.env.FOOTBALL_API_KEY },
      signal: AbortSignal.timeout(10000), // завислий запит не блокуватиме сповіщення
    });
  const response = await load().catch(load);

  if (response.status === 429) {
    // API підказує, через скільки секунд ліміт оновиться — чекаємо і пробуємо ще раз
    const wait = Number(response.headers.get('X-RequestCounter-Reset')) || 60;
    if (retry && wait <= 60) {
      await sleep((wait + 1) * 1000);
      return request(path, cacheTime, false);
    }
    throw new Error('Забагато запитів. Спробуй через хвилину.');
  }
  if (response.status === 403) {
    throw new Error('Немає доступу до цих даних (перевір FOOTBALL_API_KEY).');
  }
  if (!response.ok) {
    throw new Error(`Помилка API: ${response.status}`);
  }

  // Одразу перекладаємо назви команд українською (див. teamNames.js)
  const data = localizeTeams(await response.json());
  cache.set(path, { data, time: Date.now() });
  return data;
}

// Дата у форматі YYYY-MM-DD через N днів від сьогодні
function dateAfterDays(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

// Турнірна таблиця
export async function getStandings(code) {
  if (isSdb(code)) {
    const table = await sdb.getStandings(code);
    if (!sdb.hasFullTable(code)) {
      throw new Error(
        'Повна таблиця цього турніру недоступна на безкоштовному тарифі: частина матчів не приходить. ' +
          'Дивись 🏁 Результати й 📅 Розклад.'
      );
    }
    return table;
  }
  const data = await request(`/competitions/${code}/standings`);
  const total = data.standings.find((s) => s.type === 'TOTAL');
  return total ? total.table : [];
}

// Найкращі бомбардири
export async function getScorers(code) {
  if (isSdb(code)) return []; // безкоштовне джерело не дає бомбардирів
  const data = await request(`/competitions/${code}/scorers?limit=10`);
  return data.scorers;
}

// Матчі на найближчі 7 днів
export async function getUpcomingMatches(code) {
  if (isSdb(code)) return sdb.getUpcomingMatches(code);
  const data = await request(
    `/competitions/${code}/matches?dateFrom=${dateAfterDays(0)}&dateTo=${dateAfterDays(7)}`
  );
  return data.matches.filter((m) => m.status === 'SCHEDULED' || m.status === 'TIMED');
}

// Результати за останні 7 днів
export async function getRecentResults(code) {
  if (isSdb(code)) return sdb.getRecentResults(code);
  const data = await request(
    `/competitions/${code}/matches?status=FINISHED&dateFrom=${dateAfterDays(-7)}&dateTo=${dateAfterDays(0)}`
  );
  return data.matches.slice(-10).reverse();
}

// ---------- Live-матчі ----------

// Назви турнірів за id з API-Football (для матчів, яких немає в наших списках)
const API_FOOTBALL_LEAGUES = {
  39: "Прем'єр-ліга",
  140: 'Ла Ліга',
  78: 'Бундесліга',
  135: 'Серія A',
  61: 'Ліга 1',
  2: 'Ліга чемпіонів',
  3: 'Ліга Європи',
  848: 'Ліга конференцій',
  333: "Українська Прем'єр-ліга",
};

// Матч з API-Football → наш формат: беремо наш матч (з українськими назвами),
// а рахунок, статус і хвилину — з API-Football, бо вони в реальному часі
function liveFromFixture(fixture, ourMatches) {
  const { status, timestamp } = fixture.fixture;
  const ours = matchForFixture(fixture, ourMatches);
  const team = (t) => ({ id: -t.id, name: t.name, shortName: t.name, tla: t.name.slice(0, 3).toUpperCase(), crest: t.logo });
  return {
    ...(ours || {
      id: null,
      utcDate: new Date(timestamp * 1000).toISOString(),
      homeTeam: team(fixture.teams.home),
      awayTeam: team(fixture.teams.away),
      competition: { name: API_FOOTBALL_LEAGUES[fixture.league.id] || fixture.league.name },
    }),
    status: ['HT', 'BT'].includes(status.short) ? 'PAUSED' : 'IN_PLAY',
    minute: status.short === 'P' ? 'пен.' : status.elapsed ? `${status.elapsed}${status.extra ? '+' + status.extra : ''}'` : null,
    score: { fullTime: { home: fixture.goals.home ?? 0, away: fixture.goals.away ?? 0 } },
  };
}

// Матчі, які йдуть прямо зараз (у всіх доступних лігах).
// Повертає { matches, realtime }: realtime = false, якщо рахунок може запізнюватися
export async function getLiveMatches() {
  // Наші матчі навколо сьогодні — щоб узяти українські назви й емблеми.
  // Матчі УПЛ/єврокубків беремо вже завантажені, не чекаючи (peek)
  const around = await request(`/matches?dateFrom=${dateAfterDays(-1)}&dateTo=${dateAfterDays(1)}`, 50 * 1000);
  const ourMatches = [...linkMatches(around.matches), ...sdb.peekAllMatches()];
  try {
    const fixtures = await getLiveFixtures();
    return { matches: fixtures.map((f) => liveFromFixture(f, ourMatches)), realtime: true };
  } catch (error) {
    // Немає ключа або вичерпано ліміт API-Football — показуємо football-data (із запізненням)
    console.error('Live з API-Football недоступний:', error.message);
    const [data, other] = await Promise.all([
      request('/matches?status=IN_PLAY,PAUSED', 30 * 1000),
      sdbQuick(sdb.getLiveMatches, sdb.peekLiveMatches),
    ]);
    return { matches: [...linkMatches(data.matches), ...other], realtime: false };
  }
}

// ---------- Пошук команди ----------

// Українські назви популярних клубів → як їх називає API
const TEAM_ALIASES = {
  арсенал: 'arsenal',
  челсі: 'chelsea',
  ліверпуль: 'liverpool',
  'манчестер сіті': 'man city',
  'манчестер юнайтед': 'man united',
  тоттенгем: 'tottenham',
  тоттенхем: 'tottenham',
  ньюкасл: 'newcastle',
  'астон вілла': 'aston villa',
  реал: 'real madrid',
  'реал мадрид': 'real madrid',
  барселона: 'barça',
  барса: 'barça',
  атлетіко: 'atleti',
  баварія: 'bayern',
  боруссія: 'dortmund',
  дортмунд: 'dortmund',
  ювентус: 'juventus',
  мілан: 'milan',
  інтер: 'inter',
  наполі: 'napoli',
  рома: 'roma',
  псж: 'psg',
  марсель: 'marseille',
  ліон: 'lyon',
  монако: 'monaco',
  лілль: 'lille',
  ніцца: 'nice',
  байєр: 'leverkusen',
  баєр: 'leverkusen',
  леверкузен: 'leverkusen',
  лейпциг: 'leipzig',
  штутгарт: 'stuttgart',
  айнтрахт: 'frankfurt',
  аталанта: 'atalanta',
  лаціо: 'lazio',
  фіорентина: 'fiorentina',
  болонья: 'bologna',
  севілья: 'sevilla',
  бетіс: 'betis',
  вільярреал: 'villarreal',
  валенсія: 'valencia',
  'реал сосьєдад': 'real sociedad',
  атлетік: 'athletic',
  'вест гем': 'west ham',
  брайтон: 'brighton',
  евертон: 'everton',
  'ноттінгем': 'nottingham',
};

// Усі команди з усіх ліг. Склад ліг змінюється рідко, тому кеш на добу
export async function getAllTeams() {
  const DAY = 24 * 60 * 60 * 1000;
  const teams = new Map();
  for (const code of Object.keys(LEAGUES)) {
    if (isSdb(code)) continue; // ці команди додаємо нижче з sportsdb.js
    const data = await request(`/competitions/${code}/teams`, DAY);
    for (const team of data.teams) {
      // Запам'ятовуємо національну лігу команди (Ліга чемпіонів — не її "домашня" ліга)
      const leagueCode = teams.get(team.id)?.leagueCode ?? (code === 'CL' ? null : code);
      teams.set(team.id, { ...team, leagueCode });
    }
  }
  // Клуби з топ-ліг у Лізі Європи/конференцій — це ті самі команди, що й тут
  sdb.setTwinFinder((nameEn) => findTwin([...teams.values()], nameEn));
  const other = await sdbOrEmpty(sdb.getAllTeams);
  linkUkrainianTeams(teams, other);
  return [...teams.values(), ...other];
}

// ---------- Одна команда — два джерела ----------
// Порівнюємо англійські назви за словами: "Bayern Munich" ↔ "FC Bayern München".
// Загальні слова (real, city...) важать менше, щоб "Real Madrid" не сплутати з "Atlético Madrid"

const GENERIC = new Set(['real', 'club', 'sporting', 'united', 'city', 'athletic', 'olympique', 'racing', 'union', 'dynamo', 'dinamo', 'town', 'calcio', 'football']);

function nameTokens(name) {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !['fc', 'cf', 'afc', 'ssc', 'the', 'and', 'de'].includes(t));
}

// Випадки, коли назви занадто різні, щоб зіставити автоматично (назва TheSportsDB → id football-data)
const TWIN_OVERRIDES = { Rennes: 529, 'Bayern Munich': 5, 'Paris Saint-Germain': 524, PSG: 524 };

function findTwin(teams, nameEn) {
  if (TWIN_OVERRIDES[nameEn]) return teams.find((t) => t.id === TWIN_OVERRIDES[nameEn]) || null;
  const theirs = nameTokens(nameEn);
  const important = theirs.filter((t) => !GENERIC.has(t));
  if (important.length === 0) return null;
  const close = (t, o) => o === t || (t.length >= 5 && o.length >= 5 && (o.startsWith(t) || t.startsWith(o)));
  let best = null;
  let bestScore = 0;
  let tie = false;
  for (const team of teams) {
    if (team.area?.name === 'Ukraine') continue; // українські клуби зв'язуємо окремо
    const ours = new Set([team.nameEn, team.shortNameEn].flatMap(nameTokens));
    // Кожне важливе слово має знайтися ("Union Saint-Gilloise" ≠ "Paris Saint-Germain")
    if (!important.every((t) => [...ours].some((o) => close(t, o)))) continue;
    let score = 0;
    for (const t of theirs) {
      const weight = GENERIC.has(t) ? 0.5 : 2;
      if (ours.has(t)) score += weight;
      else if (!GENERIC.has(t) && t.length >= 5 && [...ours].some((o) => o.length >= 5 && (o.startsWith(t) || t.startsWith(o)))) score += 1;
    }
    if (score > bestScore) [best, bestScore, tie] = [team, score, false];
    else if (score === bestScore && score > 0) tie = true;
  }
  // Потрібен хоча б один збіг "важливого" слова і жодних сумнівів
  return bestScore >= 2 && !tie ? best : null;
}

// ---------- Українські клуби в єврокубках ----------
// Шахтар чи Динамо в Лізі чемпіонів є і в football-data (з іншим id).
// Зв'язуємо їх з командою з УПЛ, щоб це був один клуб: картка показує всі турніри,
// а сповіщення приходять і про матчі ЛЧ.

const linkedIds = new Map(); // id у football-data → команда УПЛ

function linkUkrainianTeams(teams, other) {
  const ukrainian = other.filter((t) => t.leagueCode === 'UPL');
  for (const [id, team] of teams) {
    if (team.area?.name !== 'Ukraine') continue;
    const name = (team.nameEn || team.name).toLowerCase();
    const twin = ukrainian.find((u) => name.includes(u.nameEn.split(' ')[0].toLowerCase()));
    if (!twin) continue;
    twin.fdId = id;
    linkedIds.set(id, twin);
    teams.delete(id); // у пошуку лишаємо одну команду — українську
  }
}

// Замінює "копії" українських клубів у матчах football-data на команди УПЛ
function linkMatches(matches) {
  if (linkedIds.size === 0) return matches;
  return matches.map((m) =>
    linkedIds.has(m.homeTeam.id) || linkedIds.has(m.awayTeam.id)
      ? {
          ...m,
          homeTeam: linkedIds.get(m.homeTeam.id) || m.homeTeam,
          awayTeam: linkedIds.get(m.awayTeam.id) || m.awayTeam,
        }
      : m
  );
}

// Шукає команду за назвою: спершу точний збіг, потім частковий
export async function findTeam(query) {
  const q = query.trim().toLowerCase();
  const search = TEAM_ALIASES[q] || q;
  const teams = await getAllTeams();

  // nameEn/shortNameEn/tlaEn — англійські назви: можна шукати і "Арсенал", і "Arsenal"
  const names = (t) => [t.name, t.shortName, t.tla, t.nameEn, t.shortNameEn, t.tlaEn].filter(Boolean).map((n) => n.toLowerCase());

  return (
    teams.find((t) => names(t).includes(search)) ||
    teams.find((t) => names(t).some((n) => n.includes(search))) ||
    null
  );
}

// Останні 5 результатів і найближчі 5 матчів команди
export async function getTeamMatches(teamId) {
  if (sdb.isSportsDbTeamId(teamId)) {
    const team = await sdb.getTeam(teamId);
    const own = await sdb.getTeamMatches(teamId);
    if (!team.fdId) return own;
    // Український клуб грає ще й у Лізі чемпіонів — об'єднуємо обидва джерела
    const fd = await fdTeamMatches(team.fdId);
    return mergeTeamMatches(own, { results: linkMatches(fd.results), upcoming: linkMatches(fd.upcoming) });
  }
  // Клуб з топ-ліги: додаємо матчі ЛЄ/ЛК, якщо вони вже завантажені (не чекаємо)
  const [fd, european] = await Promise.all([fdTeamMatches(teamId), sdb.getTeamMatches(teamId, { wait: false })]);
  return mergeTeamMatches(fd, european);
}

async function fdTeamMatches(teamId) {
  const [past, future] = await Promise.all([
    request(
      `/teams/${teamId}/matches?status=FINISHED&dateFrom=${dateAfterDays(-40)}&dateTo=${dateAfterDays(0)}`
    ),
    request(
      `/teams/${teamId}/matches?status=SCHEDULED,TIMED,IN_PLAY,PAUSED&dateFrom=${dateAfterDays(0)}&dateTo=${dateAfterDays(40)}`
    ),
  ]);
  return {
    results: past.matches.slice(-5).reverse(),
    upcoming: future.matches.slice(0, 5),
  };
}

// ---------- Для сповіщень і прогнозів ----------

// Усі матчі доступних ліг за вчора / сьогодні / завтра одним запитом.
// Викликається щохвилини, тому кеш трохи менший за хвилину
export async function getMatchesAround() {
  const [data, other] = await Promise.all([
    request(`/matches?dateFrom=${dateAfterDays(-1)}&dateTo=${dateAfterDays(1)}`, 50 * 1000),
    sdbQuick(sdb.getMatchesAround, sdb.peekMatchesAround),
  ]);
  return [...linkMatches(data.matches), ...other];
}

// Усі матчі одного туру — щоб зрозуміти, чи тур уже зіграно (для поста з таблицею)
export async function getMatchdayMatches(code, matchday) {
  if (isSdb(code)) return (await sdb.getAllMatches()).filter((m) => m.competition.code === code && m.matchday === matchday);
  const data = await request(`/competitions/${code}/matches?matchday=${matchday}`, 10 * 60 * 1000);
  return data.matches;
}

// ---------- 🏆 Плей-оф Ліги чемпіонів ----------

export const KNOCKOUT_STAGES = ['PLAYOFFS', 'LAST_16', 'QUARTER_FINALS', 'SEMI_FINALS', 'FINAL'];

// Матчі плей-оф (season — рік початку сезону, наприклад 2025; без нього — поточний). Кеш 10 хв
export async function getKnockout(code = 'CL', season) {
  const data = await request(`/competitions/${code}/matches${season ? `?season=${season}` : ''}`, 10 * 60 * 1000);
  return linkMatches(data.matches.filter((m) => KNOCKOUT_STAGES.includes(m.stage)));
}

// Один матч за id
export async function getMatch(matchId) {
  if (sdb.isSportsDbMatchId(matchId)) return sdb.getMatch(matchId);
  const [match] = linkMatches([await request(`/matches/${matchId}`, 60 * 1000)]);
  return match;
}

// ---------- Для порівняння команд ----------

// Зіграні матчі команди за останні ~4 місяці (усі турніри)
export async function getSeasonResults(teamId) {
  if (sdb.isSportsDbTeamId(teamId)) {
    const team = await sdb.getTeam(teamId);
    const own = await sdb.getSeasonResults(teamId);
    const fd = team.fdId ? linkMatches(await fdSeasonResults(team.fdId)) : [];
    return [...own, ...fd].sort(byDate);
  }
  const [fd, european] = await Promise.all([fdSeasonResults(teamId), sdb.getSeasonResults(teamId, { wait: false })]);
  return [...fd, ...european].sort(byDate);
}

async function fdSeasonResults(teamId) {
  const data = await request(
    `/teams/${teamId}/matches?status=FINISHED&dateFrom=${dateAfterDays(-120)}&dateTo=${dateAfterDays(0)}`,
    10 * 60 * 1000
  );
  return data.matches;
}

// Історія особистих зустрічей (потрібен id будь-якого матчу між цими командами)
export async function getHeadToHead(matchId) {
  if (sdb.isSportsDbMatchId(matchId)) return sdb.getHeadToHead(matchId);
  const data = await request(`/matches/${matchId}/head2head?limit=10`, 60 * 60 * 1000);
  return data.matches.filter((m) => m.status === 'FINISHED');
}

// ---------- Склад команди ----------

// Тренер і гравці. Склад змінюється рідко, тому кеш на добу
export async function getSquad(teamId) {
  if (sdb.isSportsDbTeamId(teamId)) {
    const team = await sdb.getTeam(teamId);
    // Склад з API-Football вміємо шукати лише для українських клубів
    return { ...team, squad: team.leagueCode === 'UPL' ? await getUplSquad(team) : [] };
  }
  return request(`/teams/${teamId}`, 24 * 60 * 60 * 1000);
}

// Інформація про команду без складу (для кнопок під карткою — не витрачає ліміт API-Football)
export async function getTeam(teamId) {
  if (sdb.isSportsDbTeamId(teamId)) return sdb.getTeam(teamId);
  return getSquad(teamId);
}
