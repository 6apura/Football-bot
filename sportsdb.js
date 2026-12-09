// Турніри, яких немає на безкоштовному football-data.org:
// 🇺🇦 Українська Прем'єр-ліга, 🟠 Ліга Європи, 🟢 Ліга конференцій.
//
// Дані беремо з TheSportsDB (безкоштовний публічний ключ "123"). Обмеження:
//   - ~30 запитів на хвилину (тому запити йдуть по черзі з паузою);
//   - таблиця лише топ-5, а матчі — тільки по одному туру за запит.
// Тож ми завантажуємо всі тури сезону і САМІ рахуємо турнірну таблицю.
// Зіграні тури зберігаємо у файл, щоб після перезапуску не качати їх знову.
//
// Щоб решта бота нічого не помітила, перетворюємо дані у той самий формат,
// що й у football-data.org (homeTeam, score.fullTime, status...).

import fs from 'fs';
import path from 'path';
import { DATA_DIR } from './db.js';

const API_URL = 'https://www.thesportsdb.com/api/v1/json/123';

// code → налаштування турніру
//   rounds — скільки турів (в єврокубках — турів основного етапу; плей-оф поки не підтримується)
//   cup    — єврокубок: відкидаємо літню кваліфікацію, таблиця — лише основний етап до лютого
export const COMPETITIONS = {
  UPL: { id: 4354, name: "Українська Прем'єр-ліга", rounds: 30 },
  EL: { id: 4481, name: 'Ліга Європи', rounds: 8, cup: true },
  ECL: { id: 5071, name: 'Ліга конференцій', rounds: 6, cup: true },
};
export const isSportsDbCode = (code) => code in COMPETITIONS;

// Щоб id команд і матчів не збіглися з id з football-data, додаємо зсув
const TEAM_OFFSET = 10_000_000;
const MATCH_OFFSET = 100_000_000;
export const isSportsDbTeamId = (id) => id >= TEAM_OFFSET && id < MATCH_OFFSET;
export const isSportsDbMatchId = (id) => id >= MATCH_OFFSET;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// ---------- Запити з чергою (не частіше ніж раз на 4 секунди) ----------
// Безкоштовний ключ має ліміт запитів на хвилину. Якщо його перевищити, TheSportsDB
// відповідає 429 і просить зачекати (Retry-After) — тоді чекаємо й пробуємо ще раз

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let queue = Promise.resolve();
let lastRequest = 0;

function request(urlPath) {
  const run = async () => {
    const wait = lastRequest + 4000 - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();

    // Тайм-аут: завислий запит інакше заблокував би всю чергу назавжди
    let response = await fetch(API_URL + urlPath, { signal: AbortSignal.timeout(20000) });
    if (response.status === 429) {
      const retry = Number(response.headers.get('Retry-After')) || 60;
      // Це не помилка — звичайне очікування, тому console.log (а не warn: Railway фарбує його червоним)
      console.log(`⏳ TheSportsDB просить зачекати ${retry} с (ліміт безкоштовного ключа) — чекаю`);
      await sleep((retry + 1) * 1000);
      lastRequest = Date.now();
      response = await fetch(API_URL + urlPath, { signal: AbortSignal.timeout(20000) });
    }
    if (!response.ok) throw new Error(`Помилка API TheSportsDB: ${response.status}`);
    return response.json();
  };
  // Кожен новий запит чекає, поки завершиться попередній
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

// ---------- Назви українською (за англійською назвою з TheSportsDB) ----------

const UA_NAMES = {
  // УПЛ
  'Shakhtar Donetsk': ['Шахтар Донецьк', 'Шахтар', 'ШАХ'],
  'Dynamo Kyiv': ['Динамо Київ', 'Динамо Київ', 'ДИН'],
  'Polissya Zhytomyr': ['Полісся Житомир', 'Полісся', 'ПОЛ'],
  'LNZ Cherkasy': ['ЛНЗ Черкаси', 'ЛНЗ', 'ЛНЗ'],
  'Metalist 1925 Kharkiv': ['Металіст 1925 Харків', 'Металіст 1925', 'МЕТ'],
  Kharkiv: ['Харків', 'Харків', 'ХАР'],
  'Kryvbas Kryvyi Rih': ['Кривбас Кривий Ріг', 'Кривбас', 'КРИ'],
  'Karpaty Lviv': ['Карпати Львів', 'Карпати', 'КАР'],
  'Obolon Kyiv': ['Оболонь Київ', 'Оболонь', 'ОБО'],
  'Epitsentr Kamianets-Podilsky': ["Епіцентр Кам'янець-Подільський", 'Епіцентр', 'ЕПІ'],
  'Kolos Kovalivka': ['Колос Ковалівка', 'Колос', 'КОЛ'],
  'Bukovyna Chernivtsi': ['Буковина Чернівці', 'Буковина', 'БУК'],
  'Chornomorets Odesa': ['Чорноморець Одеса', 'Чорноморець', 'ЧОР'],
  'Zorya Luhansk': ['Зоря Луганськ', 'Зоря', 'ЗОР'],
  Kudrivka: ['Кудрівка', 'Кудрівка', 'КУД'],
  'Veres Rivne': ['Верес Рівне', 'Верес', 'ВЕР'],
  'Livyi Bereh Kyiv': ['Лівий Берег Київ', 'Лівий Берег', 'ЛБК'],
  Oleksandriya: ['Олександрія', 'Олександрія', 'ОЛЕ'],
  'Rukh Lviv': ['Рух Львів', 'Рух', 'РУХ'],
  'Vorskla Poltava': ['Ворскла Полтава', 'Ворскла', 'ВОР'],
  'Inhulets Petrove': ['Інгулець Петрове', 'Інгулець', 'ІНГ'],
  'Metalist Kharkiv': ['Металіст Харків', 'Металіст', 'МЕТ'],

  // Єврокубки (клуби з топ-5 ліг беруться з football-data, тут — решта).
  // Без абревіатури — її візьмемо з перших трьох літер короткої назви
  Ajax: ['Аякс'],
  Benfica: ['Бенфіка'],
  Braga: ['Брага'],
  Porto: ['Порту'],
  'Sporting CP': ['Спортінг'],
  Torreense: ['Торренсе'],
  Celtic: ['Селтік'],
  Rangers: ['Рейнджерс'],
  'Heart of Midlothian': ['Гартс'],
  Olympiacos: ['Олімпіакос'],
  Panathinaikos: ['Панатінаїкос'],
  PAOK: ['ПАОК'],
  OFI: ['ОФІ'],
  'AEK Athens': ['АЕК Афіни', 'АЕК'],
  Anderlecht: ['Андерлехт'],
  Gent: ['Гент'],
  'Sint-Truiden': ['Сінт-Трейден'],
  'Union Saint-Gilloise': ['Юніон Сен-Жилуаз', 'Юніон СЖ', 'ЮСЖ'],
  Genk: ['Генк'],
  'AZ Alkmaar': ['АЗ Алкмар', 'АЗ', 'АЗ'],
  Twente: ['Твенте'],
  'NEC Nijmegen': ['НЕК Неймеген', 'НЕК', 'НЕК'],
  Utrecht: ['Утрехт'],
  'Go Ahead Eagles': ['Гоу Ехед Іглз', 'Гоу Ехед', 'ГЕІ'],
  Feyenoord: ['Феєнорд'],
  PSV: ['ПСВ'],
  'Dinamo Zagreb': ['Динамо Загреб', 'Динамо З', 'ДЗГ'],
  'Hajduk Split': ['Хайдук Спліт', 'Хайдук'],
  'Crvena Zvezda': ['Црвена Звезда', 'Црвена Звезда', 'ЦЗВ'],
  'Sturm Graz': ['Штурм Грац', 'Штурм'],
  'Red Bull Salzburg': ['Ред Булл Зальцбург', 'Зальцбург', 'ЗАЛ'],
  'Rapid Wien': ['Рапід Відень', 'Рапід'],
  'Sparta Prague': ['Спарта Прага', 'Спарта'],
  'Viktoria Plzeň': ['Вікторія Пльзень', 'Вікторія'],
  Jablonec: ['Яблонець'],
  'Lech Poznań': ['Лех Познань', 'Лех'],
  'Jagiellonia Białystok': ['Ягеллонія Білосток', 'Ягеллонія'],
  'Legia Warsaw': ['Легія Варшава', 'Легія'],
  Ferencváros: ['Ференцварош'],
  'Levski Sofia': ['Левскі Софія', 'Левскі'],
  'CSKA Sofia': ['ЦСКА Софія', 'ЦСКА'],
  'Universitatea Craiova': ['Університатя Крайова', 'Крайова', 'КРА'],
  Beşiktaş: ['Бешікташ'],
  Trabzonspor: ['Трабзонспор'],
  Fenerbahçe: ['Фенербахче'],
  Galatasaray: ['Галатасарай'],
  'Omonia Nicosia': ['Омонія Нікосія', 'Омонія'],
  Pafos: ['Пафос'],
  "Hapoel Be'er Sheva": ['Хапоель Беер-Шева', 'Хапоель Б-Ш', 'ХАП'],
  'Maccabi Tel Aviv': ['Маккабі Тель-Авів', 'Маккабі ТА', 'МАК'],
  Celje: ['Целє'],
  'Ararat-Armenia': ['Арарат-Вірменія', 'Арарат', 'АРА'],
  'Kairat Almaty': ['Кайрат Алмати', 'Кайрат'],
  'Iberia 1999': ['Іберія 1999', 'Іберія'],
  Egnatia: ['Егнатія'],
  'Borac Banja Luka': ['Борац Баня-Лука', 'Борац'],
  'Lincoln Red Imps': ['Лінкольн Ред Імпс', 'Лінкольн'],
  'Inter Club d\'Escaldes': ['Інтер Ескальдес', 'Інтер Е', 'ІНЕ'],
  'Riga FC': ['Рига'],
  'Kauno Žalgiris': ['Жальгіріс Каунас', 'Жальгіріс'],
  KuPS: ['КуПС'],
  Lillestrøm: ['Ліллестрем'],
  Brann: ['Бранн'],
  Molde: ['Молде'],
  'Bodø/Glimt': ['Буде-Глімт'],
  Mjällby: ["М'єльбю"],
  'Malmö FF': ['Мальме'],
  'FC Copenhagen': ['Копенгаген'],
  'FC Midtjylland': ['Мідтьюлланн'],
  'FC Nordsjælland': ['Нордшелланн'],
  'AGF Aarhus': ['Орхус'],
  'Young Boys': ['Янг Бойз'],
  Basel: ['Базель'],
  Lugano: ['Лугано'],
  Thun: ['Тун'],
  'Slavia Prague': ['Славія Прага', 'Славія'],
  'Slovan Bratislava': ['Слован Братислава', 'Слован'],
  'Shamrock Rovers': ['Шемрок Роверс', 'Шемрок'],
};

// [повна, коротка, абревіатура] — коротку й абревіатуру можна не писати
function uaName(nameEn) {
  const entry = UA_NAMES[nameEn];
  if (!entry) return null;
  const [name, shortName = name, tla = shortName.replace(/[^А-ЯҐЄІЇа-яґєії]/g, '').slice(0, 3).toUpperCase()] = entry;
  return [name, shortName, tla];
}

// ---------- Команди ----------
//
// Одна й та сама команда може бути і тут, і в football-data (наприклад, Астон Вілла
// в Лізі Європи). football.js дає нам функцію, яка шукає таку команду серед своїх, —
// тоді використовуємо ЇЇ об'єкт, і для бота це один клуб.

const ownTeams = new Map(); // id → команди, яких немає у football-data (УПЛ, Селтік...)
const teamLeagues = new Map(); // id → національна ліга (для УПЛ)
let findTwin = null; // (англійська назва) → команда football-data або null
const twins = new Map(); // id з TheSportsDB → команда football-data або null

export function setTwinFinder(fn) {
  findTwin = fn;
  twins.clear();
}

function resolveTeam(rawId, nameEn, badge, code) {
  const teamId = TEAM_OFFSET + Number(rawId);
  if (code === 'UPL') teamLeagues.set(teamId, 'UPL');

  // Українські клуби завжди "наші" (їх двійників з football-data зв'язує football.js)
  const isUkrainian = teamLeagues.get(teamId) === 'UPL';
  if (!isUkrainian && findTwin) {
    if (!twins.has(teamId)) twins.set(teamId, findTwin(nameEn));
    const twin = twins.get(teamId);
    if (twin) {
      ownTeams.delete(teamId);
      return twin;
    }
  }

  if (!ownTeams.has(teamId)) {
    const [name, shortName, tla] = uaName(nameEn) || [
      nameEn,
      nameEn,
      nameEn.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase(),
    ];
    ownTeams.set(teamId, {
      id: teamId,
      name,
      shortName,
      tla,
      nameEn, // англійська назва — для пошуку і для API-Football
      crest: badge ? badge.replace(/\\\//g, '/') : null,
      leagueCode: null,
      area: { name: null },
    });
  }
  const team = ownTeams.get(teamId);
  if (teamLeagues.get(teamId) === 'UPL') {
    team.leagueCode = 'UPL';
    team.area.name = 'Ukraine';
  }
  return team;
}

// ---------- Перетворення матчу TheSportsDB → формат football-data ----------

const FINISHED = ['FT', 'AET', 'PEN', 'AP', 'Match Finished', 'AWD', 'WO'];
const LIVE = ['1H', '2H', 'ET', 'BT', 'P', 'LIVE', 'INT'];

const utcDateOf = (e) => (e.strTimestamp ? `${e.strTimestamp.slice(0, 19)}Z` : `${e.dateEvent}T12:00:00Z`);
const scoreOf = (value) => (value === null || value === undefined || value === '' ? null : Number(value));

function statusOf(e) {
  const utcDate = utcDateOf(e);
  const home = scoreOf(e.intHomeScore);
  let status = 'TIMED';
  if (e.strPostponed === 'yes' || /postponed|PST/i.test(e.strStatus || '')) status = 'POSTPONED';
  else if (/CANC|ABD/i.test(e.strStatus || '')) status = 'CANCELLED';
  else if (FINISHED.includes(e.strStatus)) status = 'FINISHED';
  else if (e.strStatus === 'HT') status = 'PAUSED';
  else if (LIVE.includes(e.strStatus)) status = 'IN_PLAY';
  // Інколи статус не оновлюють, хоча рахунок уже є і матч давно закінчився
  else if (home !== null && Date.now() - Date.parse(utcDate) > 3 * HOUR) status = 'FINISHED';
  return status;
}

function toMatch(e, code) {
  const utcDate = utcDateOf(e);
  const home = scoreOf(e.intHomeScore);
  const away = scoreOf(e.intAwayScore);
  const status = statusOf(e);

  return {
    id: MATCH_OFFSET + Number(e.idEvent),
    utcDate,
    status,
    matchday: Number(e.intRound) || null,
    homeTeam: resolveTeam(e.idHomeTeam, e.strHomeTeam, e.strHomeTeamBadge, code),
    awayTeam: resolveTeam(e.idAwayTeam, e.strAwayTeam, e.strAwayTeamBadge, code),
    score: { fullTime: { home, away } },
    competition: { name: COMPETITIONS[code].name, code },
  };
}

// ---------- Тури: кеш у пам'яті і у файлі ----------

function currentSeason() {
  const now = new Date();
  const y = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

const ROUNDS_FILE = path.join(DATA_DIR, 'sportsdb-rounds.json');
// Файл переживає перезапуск бота (на Railway лежить на диску /data), тому після деплою
// майже нічого не доводиться завантажувати заново:
//   UPL: { "2026-2027": { "1": [події] — зіграний тур (не зміниться),
//                         "16": { events, savedAt } — незіграний: довіряємо, поки він «свіжий» } }
//   __info: { UPL: { season, last, time } } — номер поточного туру
let saved = {};
try {
  saved = JSON.parse(fs.readFileSync(ROUNDS_FILE, 'utf8'));
} catch {
  // файлу ще немає — нічого страшного
}

function writeSaved() {
  fs.mkdirSync(path.dirname(ROUNDS_FILE), { recursive: true });
  fs.writeFileSync(ROUNDS_FILE + '.tmp', JSON.stringify(saved));
  fs.renameSync(ROUNDS_FILE + '.tmp', ROUNDS_FILE);
}

// done — тур зіграний: зберігаємо просто масив; інакше — з часом збереження
function saveRound(code, season, number, events, done) {
  const value = done ? events : { events, savedAt: Date.now() };
  saved[code] = { [season]: { ...saved[code]?.[season], [number]: value } }; // старі сезони не тримаємо
  writeSaved();
}

const rounds = new Map(); // "UPL:15" → { season, events, time, ttl }
const roundInfo = new Map(); // code → { season, last, time }

const isDone = (e) => ['FINISHED', 'CANCELLED'].includes(statusOf(e));

// Скільки довіряти незіграному туру:
//  • є незавершений матч, що почнеться в найближчі 3 години або почався за останні 12
//    (йде зараз чи ще не отримав фінальний рахунок) — 5 хв;
//  • решта (майбутні тури, давно перенесені матчі) — 3 години: розклад змінюється рідко
function freshFor(events) {
  if (!events.length) return HOUR;
  const now = Date.now();
  const soon = events.some((e) => {
    if (isDone(e)) return false;
    const kickoff = Date.parse(utcDateOf(e));
    return kickoff < now + 3 * HOUR && kickoff > now - 12 * HOUR;
  });
  return soon ? 5 * MINUTE : 3 * HOUR;
}

// Який зараз тур: беремо з останнього зіграного і найближчого матчу.
// Пам'ятаємо 10 хвилин, а після перезапуску беремо з файлу, якщо йому менше години
async function getRoundInfo(code) {
  const cached = roundInfo.get(code);
  if (cached && Date.now() - cached.time < 10 * MINUTE) return cached;
  const fromFile = saved.__info?.[code];
  if (!cached && fromFile && Date.now() - fromFile.time < HOUR) {
    roundInfo.set(code, fromFile);
    return fromFile;
  }
  const { id } = COMPETITIONS[code];
  const [past, next] = await Promise.all([
    request(`/eventspastleague.php?id=${id}`),
    request(`/eventsnextleague.php?id=${id}`),
  ]);
  const events = [...(past.events || []), ...(next.events || [])];
  const info = {
    season: events[0]?.strSeason || currentSeason(),
    last: Math.max(1, ...events.map((e) => Number(e.intRound) || 0)),
    time: Date.now(),
  };
  roundInfo.set(code, info);
  saved.__info = { ...saved.__info, [code]: info };
  writeSaved();
  return info;
}

// Тур з кешем у пам'яті і у файлі.
// Події зберігаємо "сирими" — команди підставляємо щоразу, бо зв'язки можуть з'явитися пізніше.
//   key      — номер туру
//   finished — чи цей шматок уже точно не зміниться
async function getChunk(code, season, key, url, finished) {
  const memoryKey = `${code}:${key}`;
  const cached = rounds.get(memoryKey);
  if (cached && cached.season === season && Date.now() - cached.time < cached.ttl) return cached.events;

  // Після перезапуску — з файлу: зіграний тур завжди, незіграний — поки він «свіжий»
  const fromFile = saved[code]?.[season]?.[key];
  if (fromFile && !cached) {
    if (Array.isArray(fromFile)) {
      rounds.set(memoryKey, { season, events: fromFile, time: Date.now(), ttl: 12 * HOUR });
      return fromFile;
    }
    const age = Date.now() - fromFile.savedAt;
    const fresh = freshFor(fromFile.events);
    if (age < fresh) {
      rounds.set(memoryKey, { season, events: fromFile.events, time: Date.now(), ttl: fresh - age });
      return fromFile.events;
    }
  }

  const data = await request(url);
  const events = data.events || [];
  // Зігране вже не зміниться — кешуємо на 12 годин. Незігране — див. freshFor
  const done = finished(events);
  const ttl = done ? 12 * HOUR : freshFor(events);
  rounds.set(memoryKey, { season, events, time: Date.now(), ttl });
  saveRound(code, season, key, events, done);
  return events;
}

// Безкоштовний ключ віддає не більше 50 матчів за запит. У єврокубках перші тури
// містять ще й літню кваліфікацію, і частина матчів основного етапу обрізається.
// Такі турніри позначаємо — для них не показуємо таблицю (вона була б неправильною)
const MAX_EVENTS = 50;
const incomplete = new Set();
export const hasFullTable = (code) => !incomplete.has(code);

async function loadEvents(code) {
  const { season, last } = await getRoundInfo(code);
  const { id, rounds: maxRounds, cup } = COMPETITIONS[code];
  const all = [];
  let truncated = false;
  for (let r = 1; r <= Math.min(last + 1, maxRounds); r++) {
    const url = `/eventsround.php?id=${id}&r=${r}&s=${season}`;
    const events = await getChunk(code, season, String(r), url, (list) => list.length > 0 && list.every(isDone));
    if (events.length >= MAX_EVENTS) truncated = true;
    all.push(...events);
  }
  if (truncated) incomplete.add(code);
  else incomplete.delete(code);

  // У єврокубках лишаємо лише основний етап (з вересня), без літньої кваліфікації
  const leaguePhaseStart = `${season.slice(0, 4)}-09-01`;
  return cup ? all.filter((e) => e.dateEvent >= leaguePhaseStart) : all;
}

// ---------- Усі матчі всіх турнірів ----------

let lastMatches = []; // останнє завантажене — щоб не чекати, коли не обов'язково
let loading = null;

const byDate = (a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate);

export async function getAllMatches() {
  // Якщо завантаження вже йде — чекаємо його, а не запускаємо друге
  loading ??= (async () => {
    try {
      const all = [];
      // УПЛ першою — щоб знати, які клуби українські, ще до єврокубків
      for (const code of Object.keys(COMPETITIONS)) {
        try {
          all.push(...(await loadEvents(code)).map((e) => toMatch(e, code)));
        } catch (error) {
          console.error(`${COMPETITIONS[code].name} недоступна:`, error.message);
          all.push(...lastMatches.filter((m) => m.competition.code === code)); // покажемо старе
        }
      }
      lastMatches = all.sort(byDate);
      return lastMatches;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// Те, що вже завантажено, без очікування (і тихо оновлюємо у фоні).
// Для карток команд з топ-ліг: матчі ЛЄ/ЛК — бонус, через них не варто чекати
export function peekAllMatches() {
  getAllMatches().catch(() => {});
  return lastMatches;
}

const competitionMatches = async (code) => (await getAllMatches()).filter((m) => m.competition.code === code);
const isTeamMatch = (teamId) => (m) => m.homeTeam.id === teamId || m.awayTeam.id === teamId;
const isOpen = (m) => ['TIMED', 'SCHEDULED', 'IN_PLAY', 'PAUSED'].includes(m.status);
const isLive = (m) => m.status === 'IN_PLAY' || m.status === 'PAUSED';

function inDays(m, from, to) {
  const t = Date.parse(m.utcDate);
  return t >= Date.now() + from * 24 * HOUR && t <= Date.now() + to * 24 * HOUR;
}

// ---------- Те саме, що й у football.js ----------

export async function getAllTeams() {
  await getAllMatches();
  return [...ownTeams.values()];
}

export async function getTeam(teamId) {
  if (!ownTeams.has(teamId)) await getAllMatches();
  const team = ownTeams.get(teamId);
  if (!team) throw new Error('Команду не знайдено');
  return team;
}

// Рахуємо турнірну таблицю: 3 очки за перемогу, 1 за нічию
export async function getStandings(code) {
  const rows = new Map();
  const row = (team) => {
    if (!rows.has(team.id)) {
      rows.set(team.id, { team, playedGames: 0, won: 0, draw: 0, lost: 0, points: 0, goalsFor: 0, goalsAgainst: 0 });
    }
    return rows.get(team.id);
  };

  let matches = await competitionMatches(code);
  if (COMPETITIONS[code].cup) {
    // Таблиця єврокубка — це лише основний етап (до лютого), без плей-оф
    const endYear = Number(currentSeason().slice(0, 4)) + 1;
    matches = matches.filter((m) => m.utcDate < `${endYear}-02-01`);
  }

  for (const m of matches) {
    const home = row(m.homeTeam);
    const away = row(m.awayTeam);
    if (m.status !== 'FINISHED') continue;
    const h = m.score.fullTime.home;
    const a = m.score.fullTime.away;
    for (const [r, scored, conceded] of [[home, h, a], [away, a, h]]) {
      r.playedGames++;
      r.goalsFor += scored;
      r.goalsAgainst += conceded;
      if (scored > conceded) { r.won++; r.points += 3; }
      else if (scored === conceded) { r.draw++; r.points += 1; }
      else r.lost++;
    }
  }

  return [...rows.values()]
    .map((r) => ({ ...r, goalDifference: r.goalsFor - r.goalsAgainst }))
    .sort((a, b) => b.points - a.points || b.goalDifference - a.goalDifference || b.goalsFor - a.goalsFor)
    .map((r, i) => ({ ...r, position: i + 1 }));
}

export async function getUpcomingMatches(code) {
  return (await competitionMatches(code)).filter((m) => ['TIMED', 'SCHEDULED'].includes(m.status) && inDays(m, -0.1, 7));
}

export async function getRecentResults(code) {
  const finished = (await competitionMatches(code)).filter((m) => m.status === 'FINISHED');
  return finished.slice(-10).reverse();
}

export async function getLiveMatches() {
  return (await getAllMatches()).filter(isLive);
}

export async function getMatchesAround() {
  return (await getAllMatches()).filter((m) => inDays(m, -1.5, 1.5));
}

// Те саме з уже завантаженого — без очікування (для сповіщень, коли TheSportsDB повільний)
export const peekMatchesAround = () => lastMatches.filter((m) => inDays(m, -1.5, 1.5));
export const peekLiveMatches = () => lastMatches.filter(isLive);

// wait = false — не чекати завантаження (для команд з football-data)
export async function getTeamMatches(teamId, { wait = true } = {}) {
  const all = wait ? await getAllMatches() : peekAllMatches();
  const matches = all.filter(isTeamMatch(teamId));
  return {
    results: matches.filter((m) => m.status === 'FINISHED').slice(-5).reverse(),
    upcoming: matches.filter(isOpen).slice(0, 5),
  };
}

export async function getSeasonResults(teamId, { wait = true } = {}) {
  const all = wait ? await getAllMatches() : peekAllMatches();
  return all.filter((m) => isTeamMatch(teamId)(m) && m.status === 'FINISHED');
}

export async function getMatch(matchId) {
  const match = (await getAllMatches()).find((m) => m.id === matchId);
  if (!match) throw new Error('Матч не знайдено');
  return match;
}

// Особисті зустрічі в цьому сезоні
export async function getHeadToHead(matchId) {
  const match = await getMatch(matchId);
  const ids = [match.homeTeam.id, match.awayTeam.id];
  return (await getAllMatches()).filter(
    (m) => m.status === 'FINISHED' && ids.includes(m.homeTeam.id) && ids.includes(m.awayTeam.id)
  );
}

// ---------- 👤 Гравці ----------
// Пошук за прізвищем (латиницею). Повертає лише футболістів. Кеш на добу

const playerCache = new Map();

async function cachedRequest(url) {
  const hit = playerCache.get(url);
  if (hit && Date.now() - hit.time < 24 * HOUR) return hit.data;
  const data = await request(url);
  playerCache.set(url, { data, time: Date.now() });
  return data;
}

export async function searchPlayers(name) {
  const data = await cachedRequest(`/searchplayers.php?p=${encodeURIComponent(name)}`);
  return (data.player || []).filter((p) => p.strSport === 'Soccer' && p.strStatus !== 'Retired');
}

export async function lookupPlayer(id) {
  const data = await cachedRequest(`/lookupplayer.php?id=${encodeURIComponent(id)}`);
  return (data.players || data.player || [])[0] || null;
}
