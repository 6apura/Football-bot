// 📣 Автопости в канал. Бот сам публікує в канали, де він адміністратор:
//
//   ☀️ 09:00 — анонс «Сьогодні грають» + «Результати вчора» (альбом із двох карток)
//   ⭐ 10:30 — «Матч дня»: картка-прев'ю головного матчу (форма, шанси, особисті зустрічі) + кнопка прогнозу
//   🏁 одразу після фінального свистка — картка топ-матчу (великі клуби, українські клуби, голи українців)
//   ⚽ під час топ-матчу — кожен гол (до 15 на день)
//   🇺🇦 понеділок 10:00 — «Українці в Європі»: ігри, хвилини, голи, асисти, оцінки за тиждень
//   📊 коли тур зіграно повністю — турнірна таблиця ліги
//   🔥 одразу — гарячі новини про футболістів (трансфер, травма, контракт…) українців і зірок, до 5 на день
//   🎬 після матчу — відеоогляд з YouTube (українською від MEGOGO, інакше — офіційний від ліги) для матчів великих клубів
//   📰 щогодини 10:00–22:00 — головна новина окремим постом з 5 сайтів: європейські й українські чергуються
//
// Час — каналу (CHANNEL_TZ, типово Прага). Уночі (01:00–09:00) нічого не публікуємо, щоб не будити підписників.
// Під постами — кнопки-посилання в бота (таблиця, гравець, підтримати), щоб читачі переходили в бот.
// Пости однакові для всіх каналів: картинку малюємо раз, далі шлемо її file_id.

import { InputFile, InputMediaBuilder, InlineKeyboard } from 'grammy';
import { getMatchesAround, getMatchdayMatches, getStandings, getAllTeams, LEAGUES } from './football.js';
import { compareTeams } from './compare.js';
import { getMatchEvents, budgetLeft, recentLiveFixtures, matchForFixture, getFixtureById } from './lineups.js';
import { renderCompareCard, renderTikTokSlides, renderDigestCard, renderMatchCard, renderStandingsCard, renderHotCard, renderUkrainiansCard, renderDaySummaryCard } from './cards.js';
import { collectDay, weekKey, weekSummary } from './ukrainians.js';
import { ALIASES, findPlayer } from './players.js';
import { renderDigest } from './digest.js';
import { getChannels, removeChannel, newsState, save } from './db.js';
import { ownerId } from './owner.js';
import { fetchRomano, retell, INSIDERS } from './romano.js';
import { claudeEnabled } from './claude.js';
import { findRepeats } from './repeats.js';
import { writeStory } from './story.js';
import { withTz, cityOf } from './settings.js';
import { awaitingHighlight, findHighlight, fetchFeed, feedKeysFor } from './highlights.js';

const TZ = process.env.CHANNEL_TZ || 'Europe/Prague';
const CITY = cityOf(TZ);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const MORNING_HOUR = 9;
const NEWS_HOURS = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]; // щогодини
const MAX_BIG_RESULTS = 6; // топ-матчів на день окремими постами (решта — у ранковому підсумку)
const NEWS_PER_POST = 3;
const RESULTS_WAIT = 15 * MINUTE; // скільки результат чекає на сусідні матчі
const TABLES_WITH_SUMMARY = 21; // таблиці турів, зіграних після 21:00, виходять разом з підсумком дня
const MIN_VOTES = 5; // підсумок опитування — лише якщо голосів хоча б стільки
const STORY_GAP = 20 * MINUTE; // щонайменше стільки між новиною і гарячою новиною
const MAX_POLLS = 6; // опитувань «хто переможе?» на день
const SUMMARY = { hour: 23, minute: 30 }; // підсумок дня
const MATCH_OF_DAY = { hour: 10, minute: 30 };
// Вага турніру для «Матчу дня»
const LEAGUE_WEIGHT = { CL: 6, PL: 5, PD: 4, BL1: 3, SA: 3, UPL: 3, EL: 3, FL1: 2, ECL: 2 };
const MAX_GOALS = 15; // голів топ-матчів на день
const GOAL_RESERVE = 40; // автора гола шукаємо, лише поки запитів API-Football вдосталь
const MAX_HIGHLIGHTS = 10; // відеооглядів на день
const HIGHLIGHTS_EVERY = 10 * MINUTE; // як часто зазираємо в стрічки YouTube
const UA_COLLECT_HOUR = 8; // збираємо вчорашню статистику українців
const UA_WEEKLY = { day: 1, hour: 10 }; // понеділок, 10:00
// Джерела новин (українською, лише футбол)
const SOURCES = [
  { name: 'football.ua', url: 'https://football.ua/rss2.ashx' },
  { name: 'sport.ua', url: 'https://sport.ua/uk/rss/football' },
  { name: 'football24.ua', url: 'https://football24.ua/rss/all.xml' },
  { name: 'terrikon.com', url: 'https://terrikon.com/uk/rss' },
  { name: 'sportarena.com', url: 'https://sportarena.com/uk/feed/' },
];
// Не футбол: інші види спорту (частина стрічок — про весь спорт) і загальні новини
const NOT_FOOTBALL_LINK = /football24\.ua\/sport\/|\/(boxing|box|tennis|basketball|hockey|mma|biathlon|formula-?1|cybersport|esports|wintersports|countrieselse)\//i;
const NOT_FOOTBALL = /[Бб]окс|[Нн]окаут|[Тт]еніс|[Бб]аскетбол|НБА|НХЛ|[Хх]оке|[Бб]іатлон|UFC|ММА|WBA|WBC|Формул[аиіу]|[Кк]іберспорт|[Вв]олейбол|[Гг]андбол|[Фф]утзал|[Фф][’'ʼ]?юрі|Джошуа|Усик|Ломаченк|Світолін|[Шш]ах(?:и(?![а-яіїєґ])|ів|ами|ах|іст)|шахов|[Гг]росмейстер|[Лл]егкоатлет|[Кк]росворд|Війна, день/;
// Огляди дня («Головне за день…», «Головні новини за 10 грудня»): усе потроху, часто з іншими видами спорту
const ROUNDUP = /^Головне (за|:)|Головні (спортивні |футбольні )?новини|та інші новини|[Дд]айджест/;
const RESERVE = 25; // запити API-Football, які лишаємо користувачам бота

const OUR_LEAGUES = new Set(Object.keys(LEAGUES));
const TABLE_LEAGUES = new Set(['PL', 'PD', 'BL1', 'SA', 'FL1', 'CL', 'UPL']);
const FT = new Set(['FT', 'AET', 'PEN']); // фінальний свисток в API-Football
const DONE = new Set(['FINISHED', 'AWARDED', 'POSTPONED', 'CANCELLED']);

// Великі клуби (id football-data): матчі між ними — окремим постом
export const BIG_CLUBS = new Set([
  57, 61, 64, 65, 66, 73, // Арсенал, Челсі, Ліверпуль, Ман Сіті, Ман Юнайтед, Тоттенгем
  78, 81, 86, // Атлетико, Барселона, Реал
  3, 4, 5, // Баєр, Боруссія Д, Баварія
  98, 108, 109, 113, // Мілан, Інтер, Ювентус, Наполі
  524, // ПСЖ
]);

const UA_CLUB = /^(Шахтар|Динамо Київ|Динамо К|Полісся|Олександрія|Кривбас|Зоря|Карпати|Ворскла|Рух|Оболонь|Колос|Верес|ЛНЗ|Металіст 1925|Кудрівка|Епіцентр|Інгулець|Чорноморець|Полтава)/;

// Українці в заголовках новин (як пише football.ua)
const UA_NEWS = new RegExp(
  [
    'Україн', 'збірн[аоіу] України', 'УПЛ', 'Шахтар', 'Динамо Київ', 'Динамо К', 'Полісся', 'Ребров',
    'Довбик', 'Мудрик', 'Зінченк', 'Судаков', 'Трубін', 'Лунін', 'Ціганков', 'Забарн', 'Міколенк', 'Ярмоленк',
    'Ванат', 'Шапаренк', 'Малиновськ', 'Ярмолюк', 'Бондар', 'Матвієнк', 'Різник', 'Бражк', 'Яремчук', 'Конопл',
    'Михайличенк', 'Сидорчук', 'Коваленк', 'Калюжн', 'Кащук', 'Назарин', 'Гуцуляк', 'Тимчик', 'Сваток',
  ].join('|')
);
// Про український футбол — за заголовком або розділом сайту
const UA_EXTRA = /Динамо(?! (Загреб|Бухарест|Тбілісі|Дрезден))|Суркіс|гірник(и|ів|ам)/;
const isUkrainianNews = (n) => UA_NEWS.test(n.title) || UA_EXTRA.test(n.title) || /\/(ukraine|upl)\//.test(n.link || '');
// Автори голів з API-Football (латиницею)
const UA_PLAYERS = /Dovbyk|Mudryk|Zinchenko|Sudakov|Trubin|Lunin|Tsygankov|Tsyhankov|Zabarn|Mykolenko|Yarmolenko|Vanat|Shaparenko|Malinovsk|Yarmol[iy]uk|Bondar|Matviyenko|Brazhko|Yaremchuk|Riznyk|Konoplia|Mykhailichenko|Sydorchuk|Kalyuzhnyi|Kashchuk|Nazaryna|Hutsuliak/i;
const BIG_NEWS = /Реал|Барселон|Ман(честер)? Сіті|Ман(честер)? Юнайтед|Ліверпул|Арсенал|Челсі|Баварі|ПСЖ|Ювентус|Інтер(?!в)|Мілан|Наполі|Атлеті|Боруссі|Борусі|Тоттенг|Ліг[аиі] чемпіонів|трансфер|Мбаппе|Голанд|Ямаль|Мессі|Роналду/;
// Ставки, прогнози, посилання на трансляції — у канал не беремо
const BETTING = /ставк|ставок|коефіцієнт|букмекер|прогноз|дивитися онлайн|онлайн-трансляц|live трансляц|де дивитися/i;

// ---------- Час за Києвом ----------

const kyivDay = (date = Date.now()) => new Date(date).toLocaleDateString('sv-SE', { timeZone: TZ });
const kyivHour = () => Number(new Date().toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false })) % 24;
const dayLabel = (date) => new Date(date).toLocaleDateString('uk-UA', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const awake = (hour = kyivHour()) => hour >= MORNING_HOUR || hour === 0; // з 01:00 до 09:00 мовчимо

const escape = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const name = (team) => team.shortName || team.name;
const scoreLine = (m) => `${name(m.homeTeam)} ${m.score.fullTime.home ?? 0}:${m.score.fullTime.away ?? 0} ${name(m.awayTeam)}`;
// 1 очко, 2 очки, 5 очок, 21 очко
function points(n) {
  const [d, dd] = [n % 10, n % 100];
  const word = d === 1 && dd !== 11 ? 'очко' : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? 'очки' : 'очок';
  return `${n} ${word}`;
}
// 1 гол, 2 голи, 5 голів
export function plural(n, [one, few, many]) {
  const [d, dd] = [n % 10, n % 100];
  return `${n} ${d === 1 && dd !== 11 ? one : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many}`;
}
export const cleanLeague = (code) => (LEAGUES[code] || '').replace(/^[^\p{L}]+/u, '');

// ---------- Новини з RSS ----------

const MONTHS_UA = { січ: 0, лют: 1, бер: 2, кві: 3, тра: 4, чер: 5, лип: 6, сер: 7, вер: 8, жов: 9, лис: 10, гру: 11 };

// "Вт, 08 Гру 2026 21:00:00 +0200" (football.ua пише місяці українською)
function parseDate(s) {
  const m = String(s).match(/(\d{1,2})\s+(\S{3})\S*\s+(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{4})?/);
  if (m) {
    const month = MONTHS_UA[m[2].toLowerCase()];
    if (month !== undefined) {
      const tz = m[7] || '+0000';
      const iso = `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4]}:${m[5]}:${m[6] || '00'}${tz.slice(0, 3)}:${tz.slice(3)}`;
      return Date.parse(iso);
    }
  }
  return Date.parse(s) || 0;
}

const ACCENTS = { grave: '\u0300', acute: '\u0301', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327' };
const decode = (s) =>
  String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&[mn]dash;/g, '—')
    .replace(/&hellip;/g, '…')
    .replace(/&[rl]squo;|&#8217;/g, '’')
    .replace(/&amp;/g, '&')
    // «Solid&agrave;ria» → «Solidària» (буває й закодовано двічі, тому після &amp;)
    .replace(/&([a-z])(grave|acute|circ|uml|tilde|cedil);/gi, (_, letter, mark) => (letter + ACCENTS[mark.toLowerCase()]).normalize('NFC'))
    .trim();

// Заголовок без «ФОТО.» і «(ВІДЕО)», а прізвища — не ВЕЛИКИМИ («Олег ФЕДОРЧУК» → «Олег Федорчук»)
const KEEP_CAPS = new Set(['УЄФА', 'ФІФА', 'КОНКАКАФ', 'КОНМЕБОЛ']);
export function cleanTitle(title) {
  return title
    .replace(/^((фото|відео)[.:]\s*)+/i, '')
    .replace(/\s*\((фото|відео)\)\s*$/i, '')
    .replace(/(?<=(?:^|[\s«"])[А-ЯІЇЄҐ][а-яіїєґ'’]+\s)[А-ЯІЇЄҐ][А-ЯІЇЄҐ'’-]{3,}(?=[\s:,.!?»"]|$)/g, (word) =>
      KEEP_CAPS.has(word) ? word : word.split('-').map((part) => part.slice(0, 1) + part.slice(1).toLowerCase()).join('-')
    );
}

export function parseRss(xml, source = '') {
  const tag = (item, t) => decode((item.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]);
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)].map(([, item]) => ({
    title: cleanTitle(tag(item, 'title')),
    link: tag(item, 'link'),
    time: parseDate(tag(item, 'pubDate')),
    // WordPress дописує в кінець «The post … appeared first on …»
    description: tag(item, 'description').replace(/<[^>]+>/g, '').replace(/\s*The post [\s\S]*appeared first on[\s\S]*$/, '').trim(),
    // Фото з RSS (football.ua дає мініатюру — беремо більший розмір)
    image: decode((item.match(/<(?:enclosure|media:content)[^>]+url=["']([^"']+)/) || [])[1]).replace(/\/\d+x\d+\//, '/570x380/') || null,
    source,
  }));
}

export const isFootball = (n) => !NOT_FOOTBALL_LINK.test(n.link || '') && !NOT_FOOTBALL.test(n.title || '') && !ROUNDUP.test(n.title || '') && !ROUNDUP.test(n.description || '');

// Новини з усіх джерел. Одне джерело недоступне — беремо з решти
async function fetchNews() {
  const results = await Promise.allSettled(
    SOURCES.map(async ({ name, url }) => {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (football-news-bot)' },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`${name}: RSS ${response.status}`);
      return parseRss(await response.text(), name);
    })
  );
  let items = [];
  for (const r of results) {
    if (r.status === 'fulfilled') items.push(...r.value);
    else console.error('Новини недоступні:', r.reason.message);
  }
  items = items.filter(isFootball);
  if (!items.length) throw new Error('усі джерела новин недоступні');
  return items;
}

// ---------- Однакові новини з різних сайтів ----------

// Ключові слова заголовка: «Ярмолюк підписав контракт…» і «Ярмолюк захищатиме кольори…» — про одне
const STOP = new Set(['після', 'проти', 'перед', 'матчі', 'матчу', 'клубу', 'клубом', 'гравця', 'може', 'стало', 'стали', 'відомо']);
function titleWords(title) {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^а-яіїєґa-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOP.has(w))
      .map((w) => w.slice(0, 5)) // «Ярмолюк» і «Ярмолюка» — одне слово
  );
}

export function similarTitles(a, b, share = 0.5, min = 2) {
  const [x, y] = [titleWords(a), titleWords(b)];
  if (!x.size || !y.size) return false;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / Math.min(x.size, y.size) >= share && common >= min;
}

// Вже опубліковане: за посиланням або схожим заголовком
const isSeen = (n, state) =>
  (state.seenNews || []).includes(n.link) || (state.seenTitles || []).some((t) => similarTitles(t, n.title));

function remember(state, items) {
  state.seenNews = [...items.map((n) => n.link).filter(Boolean), ...(state.seenNews || [])].slice(0, 400);
  state.seenTitles = [...new Set([...items.map((n) => n.title), ...(state.seenTitles || [])])].slice(0, 200);
}

// Прибирає новини про події, які вже були в каналі, — за змістом, а не за словами заголовка.
// Повтори запам'ятовуємо за посиланням. Claude недоступний — лишається звичайне порівняння заголовків
const REPEAT_CHECKS = 100; // запитів на день
export async function withoutRepeats(items, state, find = findRepeats) {
  if (!items.length || !state.seenTitles?.length) return items;
  const day = kyivDay();
  if (state.repeatDay !== day) [state.repeatDay, state.repeatChecks] = [day, 0];
  if (state.repeatChecks >= REPEAT_CHECKS) return items;
  state.repeatChecks++;
  try {
    const repeats = new Set(await find(items, state.seenTitles));
    state.seenNews = [...[...repeats].map((n) => n.link), ...(state.seenNews || [])].slice(0, 400);
    return items.filter((n) => !repeats.has(n));
  } catch (error) {
    console.error('Перевірка новин на повтори не вийшла:', error.message);
    return items;
  }
}

// Обирає новину й одразу переказує. Заголовки в стрічках часто без імен («Екс-тренер Португалії знайшов
// роботу»), і повтор видно лише з тексту — тому готовий переказ звіряємо з опублікованим ще раз.
// → { item, meta, story } або null, якщо всі варіанти — повтори
export async function chooseStory(items, state, { pick = firstRich, write = writeStory, find = findRepeats, ai = claudeEnabled(), tries = 4 } = {}) {
  let rest = [...items];
  while (rest.length && tries-- > 0) {
    const { item, meta } = await pick(rest);
    if (!ai) return { item, meta, story: null };
    const story = await write(item, meta).catch((error) => (console.error('Переказ новини не вийшов:', error.message), null));
    if (!story) return { item, meta, story };
    // Про інший спорт теж часом видно лише з переказу
    if (!isFootball({ title: `${story.title} ${story.lead}` })) {
      console.log(`🚫 Не лише футбол: «${story.title}»`);
      state.seenNews = [item.link, ...(state.seenNews || [])].slice(0, 400);
      rest = rest.filter((n) => n !== item);
      continue;
    }
    const draft = { title: story.title, description: story.lead, link: item.link };
    const obvious = (state.seenTitles || []).some((t) => similarTitles(t, story.title, 0.8, 4));
    if (!obvious && (await withoutRepeats([draft], state, find)).length) return { item, meta, story };
    console.log(`♻️ Повтор після переказу: «${story.title}»`);
    state.seenNews = [item.link, ...(state.seenNews || [])].slice(0, 400);
    rest = rest.filter((n) => n !== item);
  }
  return null;
}

// Обираємо новини: свіжі (до 6 год), без ставок, ще не опубліковані.
// Європейські й українські чергуються: після посту про українців першою йде Європа, і навпаки
// (state.lastNewsUa). Потрібних немає — беремо інші. Перший пост — про українців
export function pickNews(items, state = {}, now = Date.now(), limit = NEWS_PER_POST) {
  const wantUkrainian = state.lastNewsUa !== true;
  const score = (n) => (isUkrainianNews(n) === wantUkrainian ? 10 : 0) + (BIG_NEWS.test(n.title) ? 1 : 0) + (starIn(n.title) ? 1 : 0);
  const picked = [];
  const candidates = items
    .filter((n) => n.title && n.link && !BETTING.test(n.title) && now - n.time < 6 * HOUR && !isSeen(n, state))
    .map((n) => ({ ...n, ukrainian: isUkrainianNews(n), score: score(n) }))
    .sort((a, b) => b.score - a.score || b.time - a.time);
  for (const n of candidates) {
    if (picked.length >= limit) break;
    if (!picked.some((p) => similarTitles(p.title, n.title))) picked.push(n); // та сама новина з іншого сайту
  }
  return picked;
}

// ---------- 🔥 Гарячі новини ----------

// Тип події (перший, що підійшов). Без події новина не гаряча — це чутки чи інтерв'ю
const HOT_TYPES = [
  ['ТРАВМА', /травм|пошкодж|операці|вибув на|вибуде/i],
  ['КОНТРАКТ', /контракт|продовжив угоду/i],
  ['ТРАНСФЕР', /перейш|перехід|перейде|трансфер|оренд|викуп|продан|продав|придбав|приєднав|став гравцем|here we go/i],
  ['НАГОРОДА', /визнали найкращ|найкращим гравцем|золот\w* м'яч|нагород|приз /i],
  ['ТРЕНЕР', /звільн|відставк|призначен|очолив|новим тренером|головним тренером/i],
  ['ДИСКВАЛІФІКАЦІЯ', /дискваліф|покаран|штраф/i],
  ['РЕКОРД', /рекорд|вперше в історії/i],
  ["КАР'ЄРА", /завершив кар|завершить кар|завершує кар/i],
];
// Подія вже сталася (а не «може», «цікавиться»)
const HOT_DONE = /офіційно|підписав|перейшов|продан|придбав|визнали|отримав|виграв|став гравцем|травмув|травму|пошкодж|операці|вибув|звільн|відставк|призначен|очолив|дискваліф|рекорд|завершив кар|продовжив/i;
const HOT_PER_DAY = 5;
const HOT_GAP = 40 * MINUTE;
// 📡 Романо й Орнстейн: разом до 7 постів і 30 запитів до Claude на день; старіше за 3 години не беремо
const ROMANO = { perDay: 7, callsPerDay: 30, maxAge: 3 * HOUR, every: 10 * MINUTE, pause: 30 * MINUTE };

// Що ще не розглядали: спершу Романо, у ньому — «here we go» й офіційне, далі — найсвіжіше
export function pickRomano(posts, seen = [], now = Date.now(), maxAge = ROMANO.maxAge) {
  const strong = (p) => (/here we go|\bofficial/i.test(p.text) ? 1 : 0);
  return posts
    .filter((p) => now - p.time < maxAge && !seen.includes(p.key ?? p.id))
    .sort((a, b) => (b.main ?? true) - (a.main ?? true) || strong(b) - strong(a) || b.time - a.time);
}

// Зірки: «мбаппе» → Mbappe. Шукаємо початок слова, щоб «Ямаля», «Довбика» теж знаходились
const STARS = Object.entries(ALIASES).map(([key, latin]) => [key.replace(/ь$/, ''), latin]);
const LETTER = "а-яіїєґ'’";
function starIn(title) {
  const t = title.toLowerCase();
  for (const [stem, latin] of STARS) {
    const i = t.indexOf(stem);
    if (i !== -1 && (i === 0 || !new RegExp(`[${LETTER}]`).test(t[i - 1]))) return latin;
  }
  return null;
}

// { tag, score, star } або null, якщо новина не гаряча
export function hotInfo(item) {
  if (BETTING.test(item.title)) return null;
  const type = HOT_TYPES.find(([, re]) => re.test(item.title));
  if (!type) return null;
  const star = starIn(item.title);
  const ukrainian = UA_NEWS.test(item.title);
  const score = (ukrainian ? 3 : 0) + (star ? 2 : 0) + (BIG_NEWS.test(item.title) ? 1 : 0) + (HOT_DONE.test(item.title) ? 1 : 0);
  // Подія має вже статися: «підписав», а не «має найдовший контракт» чи «може перейти»
  if (!HOT_DONE.test(item.title)) return null;
  return score >= 3 ? { tag: type[0], score, star, ukrainian } : null;
}

// Зі сторінки статті: фото (og:image), короткий опис і перші абзаци тексту
async function articleMeta(url) {
  try {
    const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (football-news-bot)' }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) return {};
    return parseArticle(await response.text(), url);
  } catch {
    return {};
  }
}

export function parseArticle(html, url = '') {
  const meta = (name) =>
    html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']+)`, 'i'))?.[1] ||
    html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${name}["']`, 'i'))?.[1];
  let image = meta('og:image') ? decode(meta('og:image')) : null;
  if (image && url && !/^https?:/.test(image)) image = new URL(image, url).href;
  // Абзаци статті: лише з тіла статті (якщо знайшли), без меню, шаблонів, підписів і реклами
  const bodyAt = html.search(/class=["'][^"']*(article-text|news-v-text|article-body|article__text|post-content)/i);
  const body = bodyAt >= 0 ? html.slice(bodyAt, bodyAt + 30000) : html;
  const clean = (s) => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const paragraphs = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    // Абзац, що майже весь — посилання, це «Читайте також», а не текст статті
    .filter(([, p]) => clean([...p.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)].map((a) => a[1]).join(' ')).length < clean(p).length * 0.5)
    // football24 вставляє табло матчу просто в абзац: «Арсенал 2 - 4 Заверш. … Огляд матчу Текст»
    .map(([, p]) => clean(p).replace(/^.*?Заверш\..*?Огляд матчу\s*/, '').replace(/ ([.,])/g, '$1'))
    .filter((p) => p.length > 60 && !/^\d{1,2} \S+ \d{4}/.test(p))
    // Картка автора: «Анастасія Прокопчук Журналістка Всі інсайди…»
    .filter((p) => !/^\S+ \S+ (Журналіст|Редактор|Автор|Кореспондент)(ка)?(\s|$)/.test(p))
    // Бічна стрічка sportarena («БОКС Ф'юрі виявився…») і реклама азартних ігор
    .filter((p) => !/^(ФУТБОЛ|БОКС|БАСКЕТБОЛ|ХОКЕЙ|ТЕНІС|АВТОСПОРТ|ЗИМОВІ|ІНШІ ВИДИ СПОРТУ|АВТОРСЬКІ МАТЕРІАЛИ)\s|азартн|КРАІЛ|ПлейСіті|букмекер|Онлайн-медіа|Сайт призначений/.test(p))
    .filter((p) => !/\$\{|\{\{|cookie|підпис|реклам|©|Читайте також|Telegram|ставк|Авторизуйтесь|знайшли помилку|LIVE|&copy;|Усі права|Усі матеріали|При використанні|Будь в курсі|^Джерело:|appeared first|Photo by|Getty Images|Заверш\./i.test(p));
  return { image, description: decode(meta('og:description') || ''), paragraphs };
}

// Перші речення до ~limit символів, не обриваючи на півслові
function firstSentences(text, limit) {
  const sentences = String(text).match(/[^.!?…]+[.!?…]+["»”]?\s*|[^.!?…]+$/g) || [];
  let out = '';
  for (const s of sentences) {
    if ((out + s).length > limit) break;
    out += s;
  }
  return (out || String(text).slice(0, limit - 1) + '…').trim();
}

// Емодзі до заголовка — за змістом новини
const HOT_EMOJI = { ТРАВМА: '🚑', КОНТРАКТ: '📝', ТРАНСФЕР: '✍️', НАГОРОДА: '🏆', ТРЕНЕР: '👔', ДИСКВАЛІФІКАЦІЯ: '🟥', ЗАЯВА: '🗣', РЕКОРД: '📈', "КАР'ЄРА": '👋' };
function headlineEmoji(item, hot) {
  if (hot) return HOT_EMOJI[hot.tag] || '🔥';
  if (/забив|гол\b|голом|дубль|хет-трик|\d+:\d+/i.test(item.title)) return '⚽';
  if (/переміг|перемог|розгром|обігра/i.test(item.title)) return '💪';
  if (/травм/i.test(item.title)) return '🚑';
  if (/трансфер|перейш|оренд/i.test(item.title)) return '✍️';
  return UA_NEWS.test(item.title) ? '🇺🇦' : '⚡';
}

// Текст російською (terrikon віддає його й на українській сторінці) без перекладу не публікуємо
const isRussian = (s) => /[ыэъё]/i.test(String(s || ''));

// Докладний пост із переказу (story.js): заголовок, суть, факти списком, цитата — скільки влізе в підпис
export function detailedCaption(item, story, { hot = null, signature = '' } = {}) {
  const tail =
    `\n\n<i>${item.credit || 'Фото й джерело'}: <a href="${escape(item.link)}">${escape(item.source || new URL(item.link).hostname)}</a></i>` +
    (signature ? `\n\n${signature}` : '');
  const visible = (s) => s.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_').length;
  let text = `${hot ? '🔥 ' : ''}<b>${escape(story.title)}</b> ${headlineEmoji({ title: story.title }, hot)}\n\n${escape(firstSentences(story.lead, 500))}`;
  const quote = story.quote ? `\n\n<blockquote>«${escape(story.quote)}»\n— ${escape(story.quoteAuthor)}</blockquote>` : '';
  const room = () => 1010 - visible(text) - visible(tail);
  const keepQuote = visible(quote) < room() - 150 ? quote : ''; // довга цитата не має витіснити факти
  let first = true;
  for (const fact of story.facts) {
    const line = `${first ? '\n' : ''}\n▪️ ${escape(fact)}`;
    if (visible(line) > room() - visible(keepQuote)) continue;
    text += line;
    first = false;
  }
  return text + keepQuote + tail;
}

// Запасний варіант без Claude — готові речення статті.
// Пост у стилі новинного каналу: жирний заголовок, 2–3 речення, цитата, посилання на джерело, підпис.
// Telegram дозволяє до 1024 символів у підписі до фото — рахуємо видимий текст
export function storyCaption(item, { hot = null, paragraphs = [], description = '', signature = '' } = {}) {
  // Майже дослівний повтор: схожі слова і схожа довжина (суть статті завжди «про те саме», що й заголовок)
  const nearDup = (a, b) => similarTitles(a, b) && Math.min(a.length, b.length) / Math.max(a.length, b.length) > 0.6;
  paragraphs = paragraphs.filter((p) => !isRussian(p));
  if (isRussian(description)) description = '';
  const repeatsTitle = (t) => nearDup(t, item.title);
  const title = `${hot ? '🔥 ' : ''}<b>${escape(item.title)}</b> ${headlineEmoji(item, hot)}`;
  // Суть: найдовший з описів (RSS чи сторінки), або перший абзац статті
  const lead = [item.description, description, paragraphs[0]]
    .map((t) => String(t || '').trim())
    .filter((t) => t.length > 20 && !repeatsTitle(t))
    .sort((a, b) => b.length - a.length)[0] || '';
  // Цитата: абзац із прямою мовою «…», якщо він не той самий, що й суть
  const isQuote = (p) =>
    /^\s*["«„“—–-]/.test(p) ||
    /«[^»]{40,}»/.test(p) ||
    /["»”],?\s*[—–-]\s*(сказав|заявив|зазначив|додав|розповів|наголосив|підсумував|відзначив|поділився|пояснив)/i.test(p);
  const quote = paragraphs.find((p) => isQuote(p) && !lead.includes(p.slice(0, 40)));
  const tail =
    `\n\n<i>${item.credit || 'Фото й джерело'}: <a href="${escape(item.link)}">${escape(item.source || new URL(item.link).hostname)}</a></i>` +
    (signature ? `\n\n${signature}` : '');
  const visible = (s) => s.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_').length;
  let budget = 1000 - visible(title) - visible(tail);
  let body = '';
  if (lead) {
    // Суть + наступні абзаци статті, поки не набереться 4–5 речень (~600 символів)
    let text = firstSentences(lead, Math.min(600, budget - 10));
    for (const p of paragraphs) {
      if (text.length > 430 || isQuote(p) || text.includes(p.slice(0, 40)) || repeatsTitle(p) || nearDup(p, text)) continue;
      const more = firstSentences(p, Math.min(600, budget - 10) - text.length - 2);
      if (more.length > 30 && !more.endsWith('…')) text += `\n\n${more}`;
    }
    body += `\n\n${escape(text)}`;
    budget -= text.length + 2;
  }
  if (quote && budget > 120) {
    let text = firstSentences(quote, Math.min(350, budget - 10));
    // Обрізали пряму мову — закриваємо лапки
    if (/^\s*"/.test(text) && (text.match(/"/g) || []).length % 2) text += '"';
    if ((text.match(/«/g) || []).length > (text.match(/»/g) || []).length) text += '»';
    body += `\n\n<blockquote>${escape(text)}</blockquote>`;
  }
  return title + body + tail;
}

// Фото гравця з TheSportsDB (не чекаємо довше 20 с — без фото теж гарно)
async function playerPhoto(latin) {
  if (!latin) return null;
  const found = await Promise.race([findPlayer(latin), new Promise((r) => setTimeout(() => r(null), 20000))]).catch(() => null);
  const p = found?.player;
  return p?.strCutout || p?.strRender || null;
}

// ---------- Що вважаємо топ-матчем ----------

export const isUkrainianClub = (team) => UA_CLUB.test(name(team) || '');

function isBigMatch(m) {
  const code = m.competition?.code;
  if (code === 'UPL') return /Шахтар|Динамо/.test(name(m.homeTeam) + ' ' + name(m.awayTeam)); // у УПЛ — матчі грандів
  if (isUkrainianClub(m.homeTeam) || isUkrainianClub(m.awayTeam)) return true; // наші в єврокубках
  return BIG_CLUBS.has(m.homeTeam.id) && BIG_CLUBS.has(m.awayTeam.id);
}

// За чим стежимо в каналі: топ-матчі та анонсований «Матч дня» (motdId), навіть якщо в ньому
// лише один великий клуб — раз анонсували, покажемо голи й результат
export const isFollowed = (m, motdId) => isBigMatch(m) || (motdId != null && m.id === motdId);

// Головні матчі для відеоогляду: топ-матчі, «Матч дня», хоча б один великий клуб — їх беремо першими
// й будь-якою мовою. Решту матчів наших ліг — лише якщо є огляд українською
export const wantsHighlight = (m, motdId) =>
  isFollowed(m, motdId) || BIG_CLUBS.has(m.homeTeam?.id) || BIG_CLUBS.has(m.awayTeam?.id);

const isGoal = (e) => e.type === 'Goal' && e.detail !== 'Missed Penalty';
const isLive = (m) => m.status === 'IN_PLAY' || m.status === 'PAUSED';
const isUpcoming = (m) => m.status === 'SCHEDULED' || m.status === 'TIMED';
const scoreOf = (m) => `${m.score.fullTime.home ?? 0}:${m.score.fullTime.away ?? 0}`;
const kyivWeekday = () => new Date(new Date().toLocaleString('en-US', { timeZone: TZ })).getDay();

// "67' B. Saka (пен.) · асист D. Rice"
function goalNote(goal) {
  if (!goal) return null;
  const kind = goal.detail === 'Own Goal' ? ' (автогол)' : goal.detail === 'Penalty' ? ' (пен.)' : '';
  const assist = goal.assist?.name ? ` · асист ${goal.assist.name}` : '';
  return `${minute(goal)} ${goal.player?.name || ''}${kind}${assist}`;
}
const minute = (e) => `${e.time.elapsed}${e.time.extra ? '+' + e.time.extra : ''}'`;

// Наскільки матч цікавий: турнір + великі клуби + наші клуби в єврокубках
export function matchWeight(m) {
  const code = m.competition?.code;
  let score = LEAGUE_WEIGHT[code] || 0;
  for (const t of [m.homeTeam, m.awayTeam]) {
    if (BIG_CLUBS.has(t.id)) score += 4;
    if (code !== 'UPL' && isUkrainianClub(t)) score += 5;
  }
  return isBigMatch(m) ? score + 4 : score;
}

// ⭐ Матч дня: найцікавіший матч сьогодні, що почнеться не раніше ніж за годину.
// Нічого вартого — не публікуємо
export function pickMatchOfDay(matches, now = Date.now(), date = now, minScore = 7) {
  const today = kyivDay(date);
  let best = null;
  let bestScore = 0;
  for (const m of matches) {
    if (!isUpcoming(m) || kyivDay(m.utcDate) !== today || Date.parse(m.utcDate) - now < HOUR) continue;
    const score = matchWeight(m);
    if (score > bestScore) [best, bestScore] = [m, score];
  }
  return bestScore >= minScore ? best : null;
}

// Підпис до каруселі TikTok — звичайний текст, щоб одразу скопіювати
export const hashtag = (s) => '#' + String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/^серіяa$/, 'серіяа'); // «Серія A» — з латинською A
export function tiktokCaption(m) {
  const [home, away] = [name(m.homeTeam), name(m.awayTeam)];
  const tags = ['#футбол', hashtag(home), hashtag(away), hashtag(cleanLeague(m.competition?.code).split('—').pop()), '#матчдня', '#прогноз'];
  return `${home} — ${away}: хто переможе? ⚽\nПиши свій рахунок у коментарях 👇\n\n${[...new Set(tags)].filter((t) => t.length > 1).join(' ')}`;
}

// Порівняння команд матчу (з лігою кожної — для місця в таблиці)
async function compareMatch(m) {
  const all = await getAllTeams().catch(() => []);
  const full = (t) => all.find((x) => x.id === t.id) || t;
  return compareTeams(full(m.homeTeam), full(m.awayTeam));
}

// Дані для слайдів і відео «Матч дня»: [порівняння команд, підписи].
// Час — київський: у TikTok нас бачать переважно з України
export async function tiktokMatchData(m, channel = 'third_half_ua') {
  const kyiv = (options) => new Date(m.utcDate).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv', ...options });
  return [
    await compareMatch(m),
    {
      league: cleanLeague(m.competition?.code).split('—').pop().trim(),
      when: `${kyiv({ day: 'numeric', month: 'long' })} · ${kyiv({ hour: '2-digit', minute: '2-digit' })} (Київ)`,
      channel,
    },
  ];
}

// Карусель «Матч дня» для TikTok: 4 слайди і підпис (бот надсилає їх власнику, tiktok.js зберігає в папку)
export async function buildTikTok(m, channel) {
  return { slides: await renderTikTokSlides(...(await tiktokMatchData(m, channel))), caption: tiktokCaption(m) };
}

// Топ-матч сьогодні чи завтра, а якщо немає — найцікавіший з решти. null — матчів немає
// skip — id матчу, який уже взяли (щоб знайти другий)
export async function findTikTokMatch(now = Date.now(), skip = null) {
  const matches = (await getMatchesAround()).filter((m) => OUR_LEAGUES.has(m.competition?.code) && m.id !== skip);
  const tomorrow = now + 24 * HOUR;
  return (
    pickMatchOfDay(matches, now) || pickMatchOfDay(matches, now, tomorrow) ||
    pickMatchOfDay(matches, now, now, 1) || pickMatchOfDay(matches, now, tomorrow, 1)
  );
}

async function tryEvents(m) {
  if (!process.env.API_FOOTBALL_KEY || budgetLeft() <= RESERVE) return { fixture: null, events: [] };
  try {
    return await getMatchEvents(m);
  } catch {
    return { fixture: null, events: [] };
  }
}

// ---------- Публікація ----------

// Чи є в новині що читати: фото і хоча б ~180 символів тексту. Пост з одного речення
// («Скандальний легіонер залишив клуб» без імені) — крайній випадок
export const isRich = (item, meta) =>
  Boolean(meta.image || item.image) &&
  Math.max(item.description?.length || 0, (meta.description || '').length, (meta.paragraphs || []).join(' ').length) >= 180;

// Перша змістовна новина зі списку; немає — перша з фото; немає — просто перша
async function firstRich(items) {
  let backup = null;
  for (const item of items) {
    const meta = await articleMeta(item.link);
    if (isRich(item, meta)) return { item, meta };
    if (!backup || (!(backup.meta.image || backup.item.image) && (meta.image || item.image))) backup = { item, meta };
  }
  return backup;
}

export function startNews(bot) {
  // Канал видалив бота або забрав права — більше туди не пишемо
  function handleError(channel, error) {
    const text = error.description || error.message;
    console.error(`Пост у канал «${channel.title}» не вийшов:`, text);
    if (error.error_code === 403 || /chat not found|not enough rights|kicked|CHAT_WRITE_FORBIDDEN/i.test(text)) {
      removeChannel(channel.id);
      console.log(`📣 Канал «${channel.title}» відключено`);
    }
  }

  // Кнопки-посилання під постом: відкривають бот одразу на потрібному екрані (/start з параметром)
  const username = () => {
    try {
      return bot.botInfo.username;
    } catch {
      return 'futbol_table_bot'; // бот ще не стартував
    }
  };
  const deepLink = (payload) => `https://t.me/${username()}?start=${payload}`;
  function buttons(extra = []) {
    const keyboard = new InlineKeyboard();
    for (const [label, payload] of extra) keyboard.url(label, deepLink(payload));
    if (extra.length) keyboard.row();
    return keyboard.url('🤖 Відкрити бота', deepLink('channel')).url('⭐ Підтримати', deepLink('donate'));
  }
  const tableButton = (m) => (TABLE_LEAGUES.has(m.competition?.code) ? [['📊 Таблиця', `table_${m.competition.code}`]] : []);

  // Підпис може бути функцією від каналу (наприклад, відсоток вгаданих — у кожного каналу свій)
  const captionFor = (caption, channel) => (typeof caption === 'function' ? caption(channel) : caption);

  // → [{ chat, id }] надісланих повідомлень (щоб потім можна було видалити)
  async function postPhoto(png, caption, channels = getChannels(), reply_markup = buttons()) {
    let photo = new InputFile(png, 'post.png');
    const sent = [];
    for (const channel of channels) {
      try {
        const message = await bot.api.sendPhoto(channel.id, photo, { caption: captionFor(caption, channel), parse_mode: 'HTML', reply_markup });
        photo = message.photo.at(-1).file_id;
        sent.push({ chat: channel.id, id: message.message_id });
      } catch (error) {
        handleError(channel, error);
      }
    }
    return sent;
  }

  // ⚽ У стрічці лишається лише останній пост про гол матчу: новий гол чи результат прибирають попередній
  async function dropGoalPosts(matchId) {
    const posts = newsState().goalPosts?.[matchId]?.messages || [];
    delete newsState().goalPosts?.[matchId];
    save();
    for (const { chat, id } of posts) {
      await bot.api.deleteMessage(chat, id).catch((error) => console.log('Не вдалося прибрати старий пост про гол:', error.message));
    }
  }

  // Альбом з кількох карток, підпис — під першою
  async function postAlbum(pngs, caption, channels = getChannels()) {
    if (pngs.length === 1) return postPhoto(pngs[0], caption, channels);
    const build = (sources, channel) =>
      sources.map((src, i) => InputMediaBuilder.photo(src, i === 0 ? { caption: captionFor(caption, channel), parse_mode: 'HTML' } : {}));
    let sources = pngs.map((png, i) => new InputFile(png, `card${i}.png`));
    for (const channel of channels) {
      try {
        const messages = await bot.api.sendMediaGroup(channel.id, build(sources, channel));
        sources = messages.map((m) => m.photo.at(-1).file_id);
      } catch (error) {
        handleError(channel, error);
      }
    }
  }

  // ☀️ Ранок: матчі сьогодні + результати вчора
  async function morning(channels) {
    const matches = (await getMatchesAround()).filter((m) => OUR_LEAGUES.has(m.competition?.code));
    const yesterday = kyivDay(Date.now() - 24 * HOUR);
    const finished = matches
      .filter((m) => m.status === 'FINISHED' && kyivDay(m.utcDate) === yesterday)
      .sort((a, b) => Object.keys(LEAGUES).indexOf(a.competition.code) - Object.keys(LEAGUES).indexOf(b.competition.code) || Date.parse(a.utcDate) - Date.parse(b.utcDate));

    const pngs = [];
    const today = await withTz(TZ, () => renderDigest(0)); // 0 — «чат» без улюблених команд
    if (today) pngs.push(today);
    if (finished.length) {
      const shown = finished.slice(0, 18);
      const groups = [...Map.groupBy(shown, (m) => m.competition.name)];
      pngs.push(
        await withTz(TZ, () =>
          renderDigestCard({ title: 'РЕЗУЛЬТАТИ', dateLabel: dayLabel(Date.now() - 24 * HOUR), favorites: [], groups, more: finished.length - shown.length })
        )
      );
    }
    if (!pngs.length) return false;

    const parts = [];
    if (today) parts.push(`📅 Матчі сьогодні (час: ${CITY})`);
    if (finished.length) parts.push(`🏁 Учорашні результати: ${finished.length}`);
    const hour = kyivHour();
    const greeting = hour >= 5 && hour < 12 ? '☀️ <b>Доброго ранку!</b>' : hour < 18 && hour >= 12 ? '🌤 <b>Доброго дня!</b>' : '🌙 <b>Доброго вечора!</b>';
    await postAlbum(pngs, `${greeting}\n${parts.join('\n')}\n\n#анонс #результати`, channels);
    return true;
  }

  // ⭐ Матч дня: картка порівняння команд (форма, місця, шанси, особисті зустрічі) і кнопка прогнозу
  async function postMatchOfDay(m, channels = getChannels()) {
    const comparison = await compareMatch(m);
    const p = comparison.prediction;
    const time = new Date(m.utcDate).toLocaleTimeString('uk-UA', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const league = (LEAGUES[m.competition?.code] || m.competition?.name || '').replace(/^[^\p{L}]+/u, '');
    const caption =
      `⭐ <b>МАТЧ ДНЯ</b>\n\n` +
      `⚽ <b>${escape(name(m.homeTeam))} — ${escape(name(m.awayTeam))}</b>\n` +
      `🏆 ${escape(league)} · ⏰ ${time} (${CITY})\n\n` +
      `📈 Шанси: ${escape(name(m.homeTeam))} ${p.winA}% · нічия ${p.draw}% · ${escape(name(m.awayTeam))} ${p.winB}%\n` +
      `🎯 Ймовірний рахунок: <b>${p.likelyScore}</b>\n\n` +
      `А ти як думаєш? Вгадай рахунок у боті — за точний 3 очки 👇\n\n#матчдня`;
    const png = await withTz(TZ, () => renderCompareCard(comparison));
    await postPhoto(png, caption, channels, buttons([['🎯 Зробити прогноз', `predict_${m.id}`], ...tableButton(m)]));
    return true;
  }

  // 🎬 Карусель для TikTok — власнику файлами (без стиснення), підпис окремо
  async function sendTikTok(chatId, m) {
    const { slides, caption } = await buildTikTok(m, getChannels().find((c) => c.username)?.username);
    await bot.api.sendMediaGroup(chatId, slides.map((png, i) => InputMediaBuilder.document(new InputFile(png, `tiktok-${i + 1}.png`))));
    await bot.api.sendMessage(
      chatId,
      `🎬 <b>Карусель для TikTok</b>\nЗбережи 4 картинки → TikTok → «+» → вибери їх по порядку → додай музику.\n\nПідпис (натисни, щоб скопіювати):\n<pre>${escape(caption)}</pre>`,
      { parse_mode: 'HTML' }
    );
  }

  // «🗳 Вгадали 64% з вас» — якщо в каналі було опитування і проголосувало досить людей
  const pollNote = (m, channel) => {
    const r = newsState().polls?.[m.id]?.votes?.[channel.id];
    return r ? `🗳 Вгадали <b>${r.pct}%</b> з вас (${plural(r.total, ['голос', 'голоси', 'голосів'])})` : '';
  };

  // 🏁 Кілька топ-матчів завершились майже разом — один пост-альбом замість окремих
  async function postResults(list) {
    if (list.length === 1) return postResult(list[0]);
    const cards = [];
    for (const m of list) {
      const { fixture, events } = await tryEvents(m);
      const ua = events.filter((e) => isGoal(e) && e.detail !== 'Own Goal' && UA_PLAYERS.test(e.player?.name || ''));
      cards.push({ m, ua, png: await withTz(TZ, () => renderMatchCard({ match: m, fixture, events })) });
    }
    const hasUa = cards.some(({ m, ua }) => ua.length || isUkrainianClub(m.homeTeam) || isUkrainianClub(m.awayTeam));
    const caption = (channel) =>
      `🏁 <b>Результати топ-матчів</b>\n\n` +
      cards
        .map(({ m, ua }) =>
          [
            `<b>${escape(scoreLine(m))}</b>`,
            ua.length && `🇺🇦 Гол українця: ${ua.map((e) => `${minute(e)} ${escape(e.player.name)}`).join(', ')}`,
            pollNote(m, channel),
          ].filter(Boolean).join('\n')
        )
        .join('\n\n') +
      `\n\n#результати${hasUa ? ' #українці' : ''}`;
    await postAlbum(cards.map((c) => c.png), caption);
  }

  // 🏁 Топ-матч щойно завершився
  async function postResult(m) {
    const { fixture, events } = await tryEvents(m);
    const uaGoals = events.filter((e) => isGoal(e) && e.detail !== 'Own Goal' && UA_PLAYERS.test(e.player?.name || ''));
    const png = await withTz(TZ, () => renderMatchCard({ match: m, fixture, events }));
    let caption = `🏁 <b>${escape(scoreLine(m))}</b>\n${escape(m.competition?.name || '')}`;
    if (uaGoals.length) caption += `\n\n🇺🇦 Гол українця: ${uaGoals.map((e) => `${minute(e)} ${escape(e.player.name)}`).join(', ')}`;
    const tags = ['#результати'];
    if (uaGoals.length || isUkrainianClub(m.homeTeam) || isUkrainianClub(m.awayTeam)) tags.push('#українці');
    const withPoll = (channel) => [caption, pollNote(m, channel), tags.join(' ')].filter(Boolean).join('\n\n');
    await postPhoto(png, withPoll, undefined, buttons(tableButton(m)));
  }

  // 📊 Тур зіграно — таблиця
  async function postTable(code, matchday) {
    const table = await getStandings(code);
    if (!table.length) return;
    const png = await renderStandingsCard({ leagueName: LEAGUES[code], code, table });
    const leader = table[0];
    const caption =
      `📊 <b>${escape(cleanLeague(code))}</b> · таблиця після ${matchday}-го туру\n` +
      `🥇 Лідер — ${escape(name(leader.team))}, ${points(leader.points)}\n\n#таблиця` +
      (code === 'UPL' ? ' #українці' : '');
    await postPhoto(png, caption, undefined, buttons([['⚽ Бомбардири й розклад', `table_${code}`]]));
  }

  // ⚽ Гол у топ-матчі
  async function postGoal(m, newGoals) {
    const { fixture, events } =
      process.env.API_FOOTBALL_KEY && budgetLeft() > GOAL_RESERVE ? await tryEvents(m) : { fixture: null, events: [] };
    const goals = events.filter(isGoal).slice(-newGoals);
    const last = goals.at(-1) || null;
    const png = await withTz(TZ, () => renderMatchCard({ match: m, fixture, events, headline: 'ГОЛ!', note: goalNote(last) }));
    const ua = goals.some((e) => e.detail !== 'Own Goal' && UA_PLAYERS.test(e.player?.name || ''));
    let caption = `⚽ <b>${newGoals > 1 ? 'ГОЛИ!' : 'ГОЛ!'}</b> ${escape(scoreLine(m))}`;
    if (goals.length) caption += '\n' + goals.map((g) => escape(goalNote(g))).join('\n');
    if (ua) caption += '\n\n🇺🇦 Забив українець!';
    caption += `\n\n${escape(m.competition?.name || '')} · #live${ua ? ' #українці' : ''}`;
    const sent = await postPhoto(png, caption, undefined, buttons(tableButton(m)));
    await dropGoalPosts(m.id); // спершу новий пост, потім прибираємо старий — стрічка не лишається порожньою
    (newsState().goalPosts ??= {})[m.id] = { messages: sent, time: Date.now() };
    save();
  }

  // 🇺🇦 Підсумок тижня українців
  async function postUkrainians(state, key, channels) {
    const rows = weekSummary(state.uaWeek?.[key]);
    if (!rows.length) return false;
    const from = new Date(key + 'T12:00:00Z');
    const to = new Date(from.getTime() + 6 * 24 * HOUR);
    const fmt = (d) => d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    const weekLabel = `${fmt(from)} — ${fmt(to)}`;
    const png = await renderUkrainiansCard({ rows, weekLabel });
    const scorers = rows.filter((r) => r.goals || r.assists);
    const best = [...rows].filter((r) => r.rating).sort((a, b) => b.rating - a.rating)[0];
    let caption = `🇺🇦 <b>Українці в Європі</b> · ${weekLabel}\n\n`;
    if (scorers.length) caption += scorers.map((r) => `${r.ua}: ${[r.goals && `⚽ ${r.goals}`, r.assists && `🅰️ ${r.assists}`].filter(Boolean).join(' ')}`).join('\n') + '\n';
    if (best) caption += `⭐ Найвища оцінка — ${best.ua} (${best.rating.toFixed(1)})\n`;
    caption += '\nТоп-ліги і єврокубки · #українці';
    await postPhoto(png, caption, channels);
    return true;
  }

  // Підпис каналу внизу поста: @username або назва
  const signature = (channel) =>
    channel.username ? `<a href="https://t.me/${channel.username}">@${channel.username}</a> ⚽` : `⚽ <b>${escape(channel.title || 'Третій тайм')}</b>`;

  // Фото зі статті: спершу даємо Telegram посилання; не вийшло (формат, розмір) — завантажуємо самі
  async function sendStoryPhoto(chatId, image, caption) {
    try {
      return await bot.api.sendPhoto(chatId, image, { caption, parse_mode: 'HTML' });
    } catch (error) {
      if (!/wrong|failed to get|HTTP URL|IMAGE_PROCESS|PHOTO_INVALID|web page/i.test(error.description || '')) throw error;
      const response = await fetch(image, { headers: { 'User-Agent': 'Mozilla/5.0 (football-news-bot)' }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw error;
      const bytes = Buffer.from(await response.arrayBuffer());
      return await bot.api.sendPhoto(chatId, new InputFile(bytes, 'photo.jpg'), { caption, parse_mode: 'HTML' });
    }
  }

  // Кнопка «Поділитися»: відкриває вибір чату з посиланням на цей самий пост.
  // Номер поста відомий лише після публікації, тому додаємо кнопку окремим запитом
  async function addShareButton(channel, message) {
    if (!channel.username || !message?.message_id) return;
    const post = `https://t.me/${channel.username}/${message.message_id}`;
    await bot.api
      .editMessageReplyMarkup(channel.id, message.message_id, {
        reply_markup: new InlineKeyboard().url('📤 Поділитися з другом', `https://t.me/share/url?url=${encodeURIComponent(post)}`),
      })
      .catch((error) => console.error('Кнопка «Поділитися» не додалась:', error.description || error.message));
  }

  // 📰 Одна новина — один пост: фото статті, заголовок, суть, цитата, «читати далі», підпис.
  // Фото немає — наша картка (для гарячих) або велике прев'ю посилання
  async function postStory(item, { hot = null, meta = null, story = null } = {}, channels = getChannels()) {
    meta ??= await articleMeta(item.link);
    let photo = meta.image || item.image || null;
    let card = null;
    for (const channel of channels) {
      const options = { hot, signature: signature(channel) };
      const caption = story ? detailedCaption(item, story, options) : storyCaption(item, { ...meta, ...options });
      try {
        if (photo) {
          try {
            const message = await sendStoryPhoto(channel.id, photo, caption);
            photo = message.photo.at(-1).file_id; // далі — без повторного завантаження
            await addShareButton(channel, message);
            continue;
          } catch (error) {
            if (error.error_code === 403 || /chat not found|not enough rights|kicked/i.test(error.description || '')) throw error;
            console.error('Фото статті не вийшло:', error.description || error.message);
            photo = null;
          }
        }
        if (hot) {
          card ??= await renderHotCard({
            title: story?.title || item.title,
            description: story?.lead || item.description,
            tag: hot.tag,
            time: new Date(item.time).toLocaleTimeString('uk-UA', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }),
            source: item.source,
            photoUrl: await playerPhoto(hot.star),
          });
          const message = await bot.api.sendPhoto(channel.id, typeof card === 'string' ? card : new InputFile(card, 'hot.png'), { caption, parse_mode: 'HTML' });
          card = message.photo.at(-1).file_id;
          await addShareButton(channel, message);
        } else {
          const message = await bot.api.sendMessage(channel.id, caption, {
            parse_mode: 'HTML',
            link_preview_options: { url: item.link, prefer_large_media: true, show_above_text: true },
          });
          await addShareButton(channel, message);
        }
      } catch (error) {
        handleError(channel, error);
      }
    }
  }

  // 📰 Новина години: найважливіша свіжа, бажано з фото
  async function postNews(state, channels) {
    const news = await fetchNews();
    let candidates = [];
    // Усі найкращі виявились повторами — дивимось наступні
    for (let round = 0; round < 2 && !candidates.length; round++) {
      candidates = pickNews(news, state, Date.now(), 12);
      if (claudeEnabled()) candidates = await withoutRepeats(candidates, state);
    }
    if (!candidates.length) return false;
    // Лише з тієї половини, чия зараз черга (європейські чи українські)
    const chosen = await chooseStory(candidates.filter((n) => n.ukrainian === candidates[0].ukrainian).slice(0, 6), state);
    if (!chosen) return false;
    remember(state, [chosen.story || chosen.item, chosen.item]); // і наш заголовок, і заголовок сайту
    state.lastNewsUa = chosen.item.ukrainian;
    save();
    await postStory(chosen.item, { meta: chosen.meta, story: chosen.story }, channels);
    return true;
  }

  // 🔥 Найгарячіша свіжа новина окремим постом. maxAge — наскільки старою може бути
  async function postHot(state, channels, maxAge = HOUR) {
    const now = Date.now();
    let hot = (await fetchNews())
      .filter((n) => n.title && n.link && now - n.time < maxAge && !isSeen(n, state))
      .map((n) => ({ ...n, hot: hotInfo(n) }))
      .filter((n) => n.hot)
      .sort((a, b) => b.hot.score - a.hot.score || b.time - a.time);
    hot = hot.slice(0, 5);
    if (claudeEnabled()) hot = await withoutRepeats(hot, state);
    if (!hot.length) return false;
    const chosen = await chooseStory(hot, state);
    if (!chosen) return false;
    const { item: best, meta, story } = chosen;
    state.lastNewsUa = isUkrainianNews(best); // гаряча новина теж рахується в чергуванні
    remember(state, [story || best, best]); // і в новини години вже не потрапить (з жодного сайту)
    save();
    await postStory(best, { hot: best.hot, meta, story }, channels);
    return true;
  }

  // 📡 Одна новина від Романо: переказ українською з посиланням на його допис
  async function postRomano(state, channels, maxAge = ROMANO.maxAge) {
    const r = (state.romano ??= { seen: [] });
    const today = kyivDay();
    if (r.day !== today) Object.assign(r, { day: today, posts: 0, calls: 0, bySource: {} });
    r.bySource ??= {};
    if (r.posts >= ROMANO.perDay) return false;
    // Джерело, що вичерпало свій денний ліміт (Орнстейн — 2), пропускаємо
    const open = (p) => !(INSIDERS.find((i) => i.channel === p.channel)?.perDay <= (r.bySource[p.channel] || 0));
    for (const post of pickRomano((await fetchRomano()).filter(open), r.seen, Date.now(), maxAge).slice(0, 3)) {
      if (r.calls >= ROMANO.callsPerDay) return false;
      r.calls++;
      const story = await retell(post, state.seenTitles);
      r.seen = [post.key ?? post.id, ...r.seen].slice(0, 150);
      save();
      if (!story) continue;
      const item = { title: story.title, description: story.text, link: post.link, time: post.time, image: post.image, source: post.source || 'Фабріціо Романо', credit: post.image ? 'Фото й джерело' : 'За даними' };
      if (isSeen(item, state)) continue; // про це вже писав інший сайт
      remember(state, [item]);
      state.lastNewsUa = isUkrainianNews(item);
      r.posts++;
      if (post.channel) r.bySource[post.channel] = (r.bySource[post.channel] || 0) + 1;
      save();
      await postStory(item, { hot: { tag: story.tag, star: story.player || null }, meta: {} }, channels);
      return true;
    }
    return false;
  }

  async function postText(text, link_preview_options, channels = getChannels(), reply_markup = buttons()) {
    for (const channel of channels) {
      try {
        await bot.api.sendMessage(channel.id, text, { parse_mode: 'HTML', link_preview_options, reply_markup });
      } catch (error) {
        handleError(channel, error);
      }
    }
  }

  // 🎬 Офіційний відеоогляд: посилання на YouTube, Telegram показує відео в пості
  async function postHighlight(m, video, channels) {
    const lines = [`▶️ <a href="${video.url}">${video.ukrainian ? 'Дивитися огляд українською' : 'Дивитися огляд'}</a>${video.ukrainian ? ' 🇺🇦' : ''}`];
    if (video.hook) lines.unshift(`<i>${escape(video.hook)}</i>`);
    if (video.worldUrl) lines.push(`🌍 Не в Україні? <a href="${video.worldUrl}">Офіційний огляд ліги</a>`);
    else if (video.uaOnly) lines.push('<i>Відео доступне лише в Україні</i>');
    const text =
      `🎬 <b>Огляд матчу</b>\n<b>${escape(scoreLine(m))}</b>\n🏆 ${escape(m.competition?.name || '')}\n\n` + lines.join('\n') + '\n\n#огляд';
    await postText(text, { url: video.url, prefer_large_media: true }, channels, buttons(tableButton(m)));
  }

  async function postHighlights(matches, state, channels, now) {
    const today = kyivDay();
    if (state.highlightDay !== today) [state.highlightDay, state.highlightCount] = [today, 0];
    if (state.highlightCount >= MAX_HIGHLIGHTS) return;
    const main = (m) => wantsHighlight(m, state.matchOfDayId);
    const waiting = matches.filter((m) => !state.highlights[m.id] && awaitingHighlight(m, now)).sort((a, b) => main(b) - main(a));
    const feeds = {};
    for (const key of new Set(waiting.flatMap(feedKeysFor))) {
      // Стрічка YouTube — лише 15 останніх відео, а MEGOGO викладає десятки на день.
      // Тож пам'ятаємо побачене за 2 доби, щоб огляд не «випав», поки до нього дійде черга
      const fresh = await fetchFeed(key).catch((error) => (console.log('Огляди:', error.message), []));
      const known = (state.feedCache ??= {})[key] || [];
      const ids = new Set(fresh.map((v) => v.id));
      feeds[key] = state.feedCache[key] = [...fresh, ...known.filter((v) => !ids.has(v.id) && now - v.time < 48 * HOUR)];
    }
    for (const m of waiting) {
      const video = findHighlight(m, feeds, now);
      if (!video || (!main(m) && !video.ukrainian)) continue;
      state.highlights[m.id] = now;
      state.highlightCount++;
      save();
      await postHighlight(m, video, channels);
      return; // по одному за раз, щоб не засипати стрічку
    }
  }

  // 🗳 Опитування «хто переможе?» за годину до топ-матчу
  async function postPoll(m, state) {
    const msgs = {};
    const question = `⚽ ${name(m.homeTeam)} — ${name(m.awayTeam)}: хто переможе?`;
    const options = [{ text: name(m.homeTeam) }, { text: 'Нічия' }, { text: name(m.awayTeam) }];
    for (const channel of getChannels()) {
      try {
        const message = await bot.api.sendPoll(channel.id, question, options, { is_anonymous: true });
        msgs[channel.id] = message.message_id;
      } catch (error) {
        handleError(channel, error);
      }
    }
    state.polls[m.id] = { msgs, time: Date.now() };
  }

  // Після свистка: закриваємо опитування й запам'ятовуємо, скільки вгадали, — це піде в пост з результатом
  async function closePoll(m, poll) {
    const home = m.score.fullTime.home ?? 0;
    const away = m.score.fullTime.away ?? 0;
    const correct = home > away ? 0 : home === away ? 1 : 2;
    poll.votes = {};
    for (const [channelId, messageId] of Object.entries(poll.msgs)) {
      try {
        const result = await bot.api.stopPoll(Number(channelId), messageId);
        const total = result.total_voter_count;
        if (total < MIN_VOTES) continue; // «100% з вас (1 голос)» виглядає сумно
        poll.votes[channelId] = { total, pct: Math.round((result.options[correct].voter_count / total) * 100) };
      } catch (error) {
        console.error('Опитування не закрилось:', error.description || error.message);
      }
    }
  }

  // 🌙 Підсумок дня: найрезультативніший матч, найбільша перемога, сенсація
  async function postDaySummary(channels, tables = []) {
    const today = kyivDay();
    const finished = (await getMatchesAround()).filter(
      (m) => OUR_LEAGUES.has(m.competition?.code) && m.status === 'FINISHED' && kyivDay(m.utcDate) === today
    );
    if (finished.length < 3) return false;
    const goals = (m) => (m.score.fullTime.home ?? 0) + (m.score.fullTime.away ?? 0);
    const margin = (m) => Math.abs((m.score.fullTime.home ?? 0) - (m.score.fullTime.away ?? 0));
    const total = finished.reduce((s, m) => s + goals(m), 0);

    const sections = [];
    const top = [...finished].sort((a, b) => goals(b) - goals(a))[0];
    if (goals(top) >= 3) sections.push(['НАЙРЕЗУЛЬТАТИВНІШИЙ МАТЧ', top, plural(goals(top), ['гол', 'голи', 'голів'])]);
    const big = [...finished].filter((m) => m !== top).sort((a, b) => margin(b) - margin(a))[0];
    if (big && margin(big) >= 3) sections.push(['НАЙБІЛЬША ПЕРЕМОГА', big, `різниця ${margin(big)}`]);

    // Сенсація: команда з низу таблиці обіграла когось значно вище (8+ місць)
    let upset = null;
    for (const m of finished) {
      const code = m.competition.code;
      if (!TABLE_LEAGUES.has(code) || code === 'CL' || margin(m) === 0) continue;
      const table = await getStandings(code).catch(() => []);
      const pos = (team) => table.find((r) => r.team.id === team.id)?.position;
      const homeWon = m.score.fullTime.home > m.score.fullTime.away;
      const [winner, loser] = homeWon ? [m.homeTeam, m.awayTeam] : [m.awayTeam, m.homeTeam];
      const [pw, pl] = [pos(winner), pos(loser)];
      if (pw && pl && pw - pl >= 8 && (!upset || pw - pl > upset.gap)) upset = { m, gap: pw - pl, note: `№${pw} обіграв №${pl}` };
    }
    if (upset) sections.push(['СЕНСАЦІЯ ДНЯ', upset.m, upset.note]);

    const ua = finished.filter((m) => isUkrainianClub(m.homeTeam) || isUkrainianClub(m.awayTeam)).slice(0, 4);
    for (const m of ua) sections.push(['УКРАЇНСЬКІ КЛУБИ', m, m.competition.name]);

    const png = await withTz(TZ, () =>
      renderDaySummaryCard({ dateLabel: dayLabel(Date.now()), matches: finished.length, goals: total, sections })
    );
    let caption = `🌙 <b>Підсумки дня</b> · ${plural(finished.length, ['матч', 'матчі', 'матчів'])}, ${plural(total, ['гол', 'голи', 'голів'])}\n`;
    for (const [title, m, note] of sections.filter(([t]) => t !== 'УКРАЇНСЬКІ КЛУБИ')) {
      caption += `\n${title === 'СЕНСАЦІЯ ДНЯ' ? '😱' : title === 'НАЙБІЛЬША ПЕРЕМОГА' ? '💪' : '🔥'} ${escape(scoreLine(m))} — ${escape(note)}`;
    }
    const pngs = [png];
    for (const [code, matchday] of tables.slice(0, 9)) {
      const table = await getStandings(code).catch(() => []);
      if (!table.length) continue;
      pngs.push(await renderStandingsCard({ leagueName: LEAGUES[code], code, table }));
      caption += `${pngs.length === 2 ? '\n' : ''}\n📊 ${escape(cleanLeague(code).split('—').pop().trim())}, ${matchday}-й тур: лідер — ${escape(name(table[0].team))}, ${points(table[0].points)}`;
    }
    caption += `\n\n#підсумки${pngs.length > 1 ? ' #таблиця' : ''}`;
    await postAlbum(pngs, caption, channels); // одна картинка — звичайний пост із кнопками
    return true;
  }

  // ⏱ Рахунок у реальному часі. football-data на безкоштовному тарифі запізнюється на кілька
  // (іноді 10+) хвилин, тому для топ-матчів беремо рахунок з API-Football — ті самі дані, що й
  // для особистих сповіщень (один спільний запит на 3 хв, ліміт не зростає).
  // Матч зник із live-списку після 90+ хв — питаємо його окремо (1 запит), чи пролунав свисток
  async function realtimeMatches(matches, state) {
    const now = Date.now();
    const watched = matches.filter(
      (m) => isFollowed(m, state.matchOfDayId) && m.status !== 'FINISHED' && now >= Date.parse(m.utcDate) && now - Date.parse(m.utcDate) < 4 * HOUR
    );
    if (!watched.length) return matches;
    const fixtures = await recentLiveFixtures({ every: 3 * MINUTE, reserve: GOAL_RESERVE });
    if (!fixtures) return matches; // свіжих даних немає — лишаємось на football-data
    const byMatch = new Map();
    for (const f of fixtures) {
      const ours = matchForFixture(f, watched);
      if (ours) byMatch.set(ours.id, f);
    }
    for (const m of watched) {
      const known = (state.live[m.id] ??= { time: now }); // без рахунку: старі голи після перезапуску не шлемо
      if (byMatch.has(m.id)) {
        known.fixtureId = byMatch.get(m.id).fixture.id;
        continue;
      }
      // Був у live, тепер немає, і вже минуло 95+ хв — можливо, фінальний свисток
      if (!known.fixtureId || known.final || now - Date.parse(m.utcDate) < 95 * MINUTE) continue;
      if (now - (known.ftCheck || 0) < 5 * MINUTE || budgetLeft() <= GOAL_RESERVE) continue;
      known.ftCheck = now;
      const f = await getFixtureById(known.fixtureId).catch(() => null);
      if (f && FT.has(f.fixture.status.short)) {
        known.final = { home: f.goals.home ?? 0, away: f.goals.away ?? 0 };
      } else if (f && !FT.has(f.fixture.status.short)) {
        byMatch.set(m.id, f); // ще грають (наприклад, додатковий час)
      }
    }
    return matches.map((m) => {
      const known = state.live[m.id];
      if (m.status === 'FINISHED' || !known) return m;
      if (known.final) return { ...m, status: 'FINISHED', score: { ...m.score, fullTime: known.final }, realtime: true };
      const f = byMatch.get(m.id);
      if (!f) return m;
      const status = ['HT', 'BT'].includes(f.fixture.status.short) ? 'PAUSED' : 'IN_PLAY';
      return { ...m, status, score: { ...m.score, fullTime: { home: f.goals.home ?? 0, away: f.goals.away ?? 0 } }, realtime: true };
    });
  }

  // ⚡ Швидка перевірка щохвилини: голи, фінальні свистки, опитування.
  // Окремо від повільної (новини, таблиці, статистика), щоб ніщо її не затримувало
  let fastRunning = false;

  async function fastCheck() {
    if (fastRunning) return;
    fastRunning = true;
    const state = newsState();
    try {
      const channels = getChannels();
      const now = Date.now();
      const hour = kyivHour();
      const today = kyivDay();
      state.results ??= {};
      state.live ??= {};

      // Каналів немає — лише позначаємо завершені матчі, щоб новий канал не отримав старе
      const matches = await realtimeMatches(
        (await getMatchesAround()).filter((m) => OUR_LEAGUES.has(m.competition?.code)),
        state
      );

      // ⚽ Голи топ-матчів: порівнюємо рахунок з попереднім
      if (state.goalDay !== today) [state.goalDay, state.goalCount] = [today, 0];
      const total = (s) => s.split(':').map(Number).reduce((a, b) => a + b, 0);
      for (const m of matches) {
        if (!isFollowed(m, state.matchOfDayId)) continue;
        const kickoff = Date.parse(m.utcDate);
        if (isUpcoming(m)) {
          if (kickoff - now < 3 * HOUR) state.live[m.id] ??= { score: '0:0', time: now };
          continue;
        }
        if (!isLive(m)) continue; // фінальний рахунок публікує «Результати»
        const current = scoreOf(m);
        const source = m.realtime ? 'api' : 'fd';
        const known = state.live[m.id];
        if (!known || known.score === undefined) {
          state.live[m.id] = { ...known, score: current, source, time: now }; // бот перезапустився посеред матчу — старі голи не шлемо
          continue;
        }
        if (known.score === current) continue;
        const newGoals = total(current) - total(known.score);
        // football-data «відстає» від уже показаного рахунку API-Football — це затримка, а не скасований гол
        if (newGoals < 0 && source === 'fd' && known.source === 'api') continue;
        // Рахунок зменшився: скасований гол чи застаріла копія даних? Віримо, лише якщо двічі поспіль
        if (newGoals < 0 && known.drop !== current) {
          known.drop = current;
          continue;
        }
        known.drop = undefined;
        known.score = current;
        known.source = source;
        known.time = now;
        save();
        if (newGoals <= 0 || !channels.length || !awake(hour) || state.goalCount >= MAX_GOALS) continue; // скасований гол — мовчимо
        state.goalCount++;
        await postGoal(m, newGoals);
      }
      for (const [id, l] of Object.entries(state.live)) if (now - l.time > 24 * HOUR) delete state.live[id];

      // 🏁 Результати топ-матчів
      if (state.bigDay !== today) [state.bigDay, state.bigCount] = [today, 0];
      state.finished ??= {};
      for (const m of matches) {
        if (m.status !== 'FINISHED' || state.results[m.id]) continue;
        state.results[m.id] = now;
        const fresh = now - Date.parse(m.utcDate) < 4 * HOUR; // після перезапуску старе не постимо
        if (!channels.length || !fresh || !awake(hour) || !isFollowed(m, state.matchOfDayId) || state.bigCount >= MAX_BIG_RESULTS) continue;
        state.bigCount++;
        state.finished[m.id] = now; // у чергу: опублікуємо разом з іншими, що ось-ось завершаться
        save();
      }

      // 🗳 Опитування за ~годину до топ-матчу; після свистка — скільки вгадали
      state.polls ??= {};
      if (state.pollDay !== today) [state.pollDay, state.pollCount] = [today, 0];
      for (const m of matches) {
        const poll = state.polls[m.id];
        if (poll) {
          if (m.status === 'FINISHED' && !poll.closed) {
            poll.closed = true;
            save();
            await closePoll(m, poll);
          }
          continue;
        }
        const left = Date.parse(m.utcDate) - now;
        if (!channels.length || !isUpcoming(m) || !isBigMatch(m) || left > 75 * MINUTE || left < 20 * MINUTE) continue;
        if (!awake(hour) || state.pollCount >= MAX_POLLS) continue;
        state.pollCount++;
        await postPoll(m, state);
        save();
      }

      // 🏁 Публікуємо чергу, коли інші топ-матчі вже не на останніх хвилинах (або чекаємо понад 15 хв)
      const queue = Object.entries(state.finished);
      if (queue.length) {
        const others = matches.some((m) => isFollowed(m, state.matchOfDayId) && isLive(m) && now - Date.parse(m.utcDate) > 85 * MINUTE);
        if (!others || now - Math.min(...queue.map(([, t]) => t)) >= RESULTS_WAIT) {
          const list = queue.map(([id]) => matches.find((m) => String(m.id) === id)).filter((m) => m?.status === 'FINISHED');
          // Застаріла копія даних може на мить «повернути» матч у live — такі лишаємо в черзі (до години)
          const done = new Set(list.map((m) => String(m.id)));
          state.finished = Object.fromEntries(queue.filter(([id, t]) => !done.has(id) && now - t < HOUR));
          save();
          if (list.length && channels.length) {
            await postResults(list);
            for (const m of list) await dropGoalPosts(m.id); // результат замінює останній пост про гол
          }
        }
      }
      for (const [id, p] of Object.entries(state.polls)) if (now - p.time > 48 * HOUR) delete state.polls[id];
      for (const [id, g] of Object.entries(state.goalPosts || {})) if (now - g.time > 24 * HOUR) delete state.goalPosts[id];
      save();
    } catch (error) {
      console.error('Помилка автопостів (live):', error.message);
    } finally {
      fastRunning = false;
    }
  }

  let running = false;

  async function check() {
    if (running) return;
    running = true;
    const state = newsState();
    try {
      const channels = getChannels();
      const now = Date.now();
      const hour = kyivHour();
      const today = kyivDay();
      state.results ??= {};
      state.tables ??= {};

      const matches = (await getMatchesAround()).filter((m) => OUR_LEAGUES.has(m.competition?.code));

      // ☀️ Ранковий пост
      if (channels.length && hour === MORNING_HOUR && state.morningDay !== today) {
        state.morningDay = today;
        save();
        await morning(channels);
      }

      // ⭐ Матч дня о 10:30
      const minuteNow = Number(new Date().toLocaleString('en-GB', { timeZone: TZ, minute: '2-digit' }));
      if (channels.length && hour === MATCH_OF_DAY.hour && minuteNow >= MATCH_OF_DAY.minute && state.matchOfDay !== today) {
        const best = pickMatchOfDay(matches, now);
        state.matchOfDay = today;
        state.matchOfDayId = best?.id ?? null; // далі fastCheck стежить за його голами й результатом
        save();
        if (best) await postMatchOfDay(best, channels).catch((error) => console.error('Матч дня не вийшов:', error.message));
        if (best && ownerId()) await sendTikTok(ownerId(), best).catch((error) => console.error('Слайди TikTok не вийшли:', error.description || error.message));
      }

      // 📊 Таблиці після туру (перевіряємо кожен тур не частіше ніж раз на 30 хв)
      if (awake(hour)) {
        const rounds = new Map();
        for (const m of matches) {
          const code = m.competition.code;
          if (m.status !== 'FINISHED' || !m.matchday || !TABLE_LEAGUES.has(code)) continue;
          if (code === 'CL' && m.stage && m.stage !== 'LEAGUE_STAGE') continue; // у плей-оф таблиці немає
          if (now - Date.parse(m.utcDate) > 36 * HOUR) continue;
          rounds.set(`${code}:${m.matchday}`, [code, m.matchday]);
        }
        for (const [key, [code, matchday]] of rounds) {
          if (state.tables[key] === 'done' || now - (state.tables[key] || 0) < 30 * MINUTE) continue;
          state.tables[key] = now;
          const round = await getMatchdayMatches(code, matchday);
          if (!round.length || round.some((m) => !DONE.has(m.status))) continue;
          state.tables[key] = 'done';
          save();
          // Публікуємо, лише якщо тур щойно завершився (14 год — щоб пережити нічну паузу).
          // Старі тури і тури, зіграні до появи каналу, просто позначаємо
          const lastKickoff = Math.max(...round.filter((m) => m.status === 'FINISHED').map((m) => Date.parse(m.utcDate)));
          if (!channels.length || now - lastKickoff > 14 * HOUR) continue;
          if (hour >= TABLES_WITH_SUMMARY && state.summaryDay !== today) {
            (state.tableQueue ??= []).push([code, matchday]);
            save();
          } else await postTable(code, matchday);
        }
        // Підсумок дня чомусь не вийшов (наприклад, бот перезапускався) — таблиці не губимо
        if (state.tableQueue?.length && (hour < TABLES_WITH_SUMMARY || state.summaryDay === today)) {
          const rest = state.tableQueue;
          state.tableQueue = [];
          save();
          for (const [code, matchday] of channels.length ? rest : []) await postTable(code, matchday);
        }
      }

      // 🇺🇦 Щоранку — вчорашня статистика українців (збираємо навіть без каналів — для огляду)
      if (hour === UA_COLLECT_HOUR && state.uaCollected !== today) {
        state.uaCollected = today;
        const yesterday = new Date(now - 24 * HOUR).toISOString().slice(0, 10);
        const added = await collectDay(state, yesterday).catch((error) => {
          console.error('Не вдалося зібрати статистику українців:', error.message);
          return 0;
        });
        if (added) console.log(`🇺🇦 Статистика українців за ${yesterday}: ${added}`);
        save();
      }
      // 🇺🇦 Понеділок — підсумок минулого тижня
      if (channels.length && kyivWeekday() === UA_WEEKLY.day && hour === UA_WEEKLY.hour && state.uaWeekly !== today) {
        state.uaWeekly = today;
        save();
        await postUkrainians(state, weekKey(kyivDay(now - 3 * 24 * HOUR)), channels);
      }

      // 🔥 Гарячі новини: перевіряємо RSS раз на 10 хв
      if (state.hotDay !== today) [state.hotDay, state.hotCount] = [today, 0];
      if (
        channels.length && awake(hour) && hour !== 0 &&
        state.hotCount < HOT_PER_DAY &&
        now - (state.lastHot || 0) > HOT_GAP &&
        now - (state.lastNews || 0) > STORY_GAP &&
        now - (state.hotCheck || 0) > 10 * MINUTE
      ) {
        state.hotCheck = now;
        if (await postHot(state, channels)) {
          state.hotCount++;
          state.lastHot = now;
        }
      }

      // 📡 Новини від Романо. Збій (наприклад, скінчився баланс Claude) не зупиняє решту постів
      if (
        channels.length && claudeEnabled() && awake(hour) && hour !== 0 &&
        now - (state.lastHot || 0) > STORY_GAP &&
        now - (state.lastNews || 0) > STORY_GAP &&
        now > (state.romanoNext || 0)
      ) {
        state.romanoNext = now + ROMANO.every;
        try {
          if (await postRomano(state, channels)) state.lastHot = Date.now();
        } catch (error) {
          state.romanoNext = now + ROMANO.pause;
          console.error('Новини Романо не вийшли:', error.message);
        }
      }

      // 🌙 Підсумок дня о 23:30
      if (channels.length && hour === SUMMARY.hour && minuteNow >= SUMMARY.minute && state.summaryDay !== today) {
        state.summaryDay = today;
        save();
        // Таблиці з черги йдуть альбомом; якщо підсумку немає (мало матчів), вийдуть окремо наступної перевірки
        if (await postDaySummary(channels, state.tableQueue || [])) state.tableQueue = [];
      }

      // 🎬 Відеоогляди матчів
      state.highlights ??= {};
      if (channels.length && awake(hour) && now >= (state.highlightsNext || 0)) {
        state.highlightsNext = now + HIGHLIGHTS_EVERY;
        await postHighlights(matches, state, channels, now);
      }
      for (const [id, time] of Object.entries(state.highlights)) if (now - time > 72 * HOUR) delete state.highlights[id];

      // 📰 Новини за розкладом
      const slot = `${today}:${hour}`;
      if (channels.length && NEWS_HOURS.includes(hour) && state.newsSlot !== slot && Date.now() - (state.lastHot || 0) > STORY_GAP) {
        state.newsSlot = slot;
        state.lastNews = Date.now();
        save();
        await postNews(state, channels);
      }

      // Прибирання: результати старші за 3 дні
      for (const [id, time] of Object.entries(state.results)) if (now - time > 72 * HOUR) delete state.results[id];
      save();
    } catch (error) {
      console.error('Помилка автопостів:', error.message);
    } finally {
      running = false;
    }
  }

  setInterval(fastCheck, MINUTE);
  setInterval(check, 2 * MINUTE);
  setTimeout(fastCheck, 15 * 1000); // перша перевірка — коли бот трохи «прогріється»
  setTimeout(check, 30 * 1000);
  console.log('📣 Автопости в канали увімкнено');

  // Для /channeltest: одразу ранковий пост і новини в канали цієї людини
  return {
    postTable, // для перевірки вручну
    postResult,
    postGoal,
    postUkrainians,
    postDaySummary,
    postMatchOfDay,
    sendTikTok,
    // /tiktok. false — матчів немає
    async tiktokNow(chatId) {
      const best = await findTikTokMatch();
      if (best) await sendTikTok(chatId, best);
      return Boolean(best);
    },
    fastCheck, // для тестів
    postNews,
    postHot,
    postRomano,
    async postNow(channels) {
      const state = newsState();
      const results = [];
      // Ранковий анонс — лише до полудня, щоб увечері тест не писав «Доброго ранку»
      if (kyivHour() < 12) results.push((await morning(channels)) ? '☀️ анонс і результати' : '☀️ сьогодні й учора матчів не було');
      else results.push('☀️ ранковий анонс пропущено — він виходить щодня о 09:00');
      const best = pickMatchOfDay((await getMatchesAround()).filter((m) => OUR_LEAGUES.has(m.competition?.code)));
      const motd = best ? await postMatchOfDay(best, channels).catch((error) => (console.error('Матч дня не вийшов:', error.message), false)) : false;
      results.push(motd ? '⭐ матч дня' : '⭐ матчу дня зараз немає (топ-матч сьогодні, що почнеться не раніше ніж за годину)');
      results.push((await postHot(state, channels, 12 * HOUR)) ? '🔥 гаряча новина' : '🔥 гарячих новин зараз немає');
      if (claudeEnabled()) {
        const done = await postRomano(state, channels, 12 * HOUR).catch((error) => (console.error('Новини Романо не вийшли:', error.message), false));
        results.push(done ? '📡 новина від Романо' : '📡 нової новини від Романо немає');
      }
      results.push((await postNews(state, channels)) ? '📰 новини' : '📰 свіжих новин замало');
      return results;
    },
  };
}
