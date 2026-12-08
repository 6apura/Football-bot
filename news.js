// 📣 Автопости в канал. Бот сам публікує в канали, де він адміністратор:
//
//   ☀️ 09:00 — анонс «Сьогодні грають» + «Результати вчора» (альбом із двох карток)
//   🏁 одразу після фінального свистка — картка топ-матчу (великі клуби, українські клуби, голи українців)
//   📊 коли тур зіграно повністю — турнірна таблиця ліги
//   🔥 одразу — гарячі новини про футболістів (трансфер, травма, контракт…) українців і зірок, до 5 на день
//   📰 11:00, 14:00, 17:00, 20:00, 22:00 — добірка з 5 свіжих новин football.ua (новини про українців — першими)
//
// Час — київський. Уночі (01:00–09:00) нічого не публікуємо, щоб не будити підписників.
// Пости однакові для всіх каналів: картинку малюємо раз, далі шлемо її file_id.

import { InputFile, InputMediaBuilder } from 'grammy';
import { getMatchesAround, getMatchdayMatches, getStandings, LEAGUES } from './football.js';
import { getMatchEvents, budgetLeft } from './lineups.js';
import { renderDigestCard, renderMatchCard, renderStandingsCard, renderNewsCard, renderHotCard } from './cards.js';
import { ALIASES, findPlayer } from './players.js';
import { renderDigest } from './digest.js';
import { getChannels, removeChannel, newsState, save } from './db.js';
import { withTz } from './settings.js';

const TZ = 'Europe/Kyiv';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const MORNING_HOUR = 9;
const NEWS_HOURS = [11, 14, 17, 20, 22];
const MAX_BIG_RESULTS = 6; // топ-матчів на день окремими постами (решта — у ранковому підсумку)
const NEWS_PER_POST = 5;
const RSS_URL = 'https://football.ua/rss2.ashx';
const RSS_SOURCE = 'football.ua';
const RESERVE = 25; // запити API-Football, які лишаємо користувачам бота

const OUR_LEAGUES = new Set(Object.keys(LEAGUES));
const TABLE_LEAGUES = new Set(['PL', 'PD', 'BL1', 'SA', 'FL1', 'CL', 'UPL']);
const DONE = new Set(['FINISHED', 'AWARDED', 'POSTPONED', 'CANCELLED']);

// Великі клуби (id football-data): матчі між ними — окремим постом
const BIG_CLUBS = new Set([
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
// Автори голів з API-Football (латиницею)
const UA_PLAYERS = /Dovbyk|Mudryk|Zinchenko|Sudakov|Trubin|Lunin|Tsygankov|Tsyhankov|Zabarn|Mykolenko|Yarmolenko|Vanat|Shaparenko|Malinovsk|Yarmol[iy]uk|Bondar|Matviyenko|Brazhko|Yaremchuk|Riznyk|Konoplia|Mykhailichenko|Sydorchuk|Kalyuzhnyi|Kashchuk|Nazaryna|Hutsuliak/i;
const BIG_NEWS = /Реал|Барселон|Ман(честер)? Сіті|Ман(честер)? Юнайтед|Ліверпул|Арсенал|Челсі|Баварі|ПСЖ|Ювентус|Інтер|Мілан|Ліга чемпіонів|трансфер|Мбаппе|Голанд|Ямаль|Мессі|Роналду/;
const BETTING = /ставк|ставок|коефіцієнт|букмекер|прогноз на матч/i;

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
const cleanLeague = (code) => (LEAGUES[code] || '').replace(/^[^\p{L}]+/u, '');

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

const decode = (s) =>
  String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();

export function parseRss(xml) {
  const tag = (item, t) => decode((item.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]);
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => ({
    title: tag(item, 'title'),
    link: tag(item, 'link'),
    time: parseDate(tag(item, 'pubDate')),
    description: tag(item, 'description').replace(/<[^>]+>/g, ''),
  }));
}

async function fetchNews() {
  const response = await fetch(RSS_URL, {
    headers: { 'User-Agent': 'Mozilla/5.0 (football-news-bot)' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`RSS ${response.status}`);
  return parseRss(await response.text());
}

// Обираємо 5 новин: свіжі (до 6 год), без ставок, ще не опубліковані; про українців — першими
export function pickNews(items, seen, now = Date.now()) {
  const score = (n) => (UA_NEWS.test(n.title) ? 3 : 0) + (BIG_NEWS.test(n.title) ? 1 : 0);
  return items
    .filter((n) => n.title && n.link && !seen.has(n.link) && !BETTING.test(n.title) && now - n.time < 6 * HOUR)
    .map((n) => ({ ...n, ukrainian: UA_NEWS.test(n.title), score: score(n) }))
    .sort((a, b) => b.score - a.score || b.time - a.time)
    .slice(0, NEWS_PER_POST);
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
  return score >= 3 ? { tag: type[0], score, star, ukrainian } : null;
}

// Чи є у статті фото для прев'ю (og:image). Нічого не завантажуємо — лише перевіряємо
async function articleImage(url) {
  try {
    const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (football-news-bot)' }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const html = await response.text();
    return html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1] || null;
  } catch {
    return null;
  }
}

// Фото гравця з TheSportsDB (не чекаємо довше 20 с — без фото теж гарно)
async function playerPhoto(latin) {
  if (!latin) return null;
  const found = await Promise.race([findPlayer(latin), new Promise((r) => setTimeout(() => r(null), 20000))]).catch(() => null);
  const p = found?.player;
  return p?.strCutout || p?.strRender || null;
}

// Підпис до картки новин: заголовки-посилання. Telegram дозволяє до 1024 символів
function newsCaption(items) {
  let budget = 1024 - 60;
  const lines = [];
  items.forEach((n, i) => {
    let title = n.title;
    const prefix = `${i + 1}. ${n.ukrainian ? '🇺🇦 ' : ''}`;
    if (prefix.length + title.length > budget) title = title.slice(0, Math.max(10, budget - prefix.length - 1)) + '…';
    budget -= prefix.length + title.length + 1;
    lines.push(`${prefix}<a href="${escape(n.link)}">${escape(title)}</a>`);
  });
  return `📰 <b>Новини футболу</b>\n\n${lines.join('\n')}\n\n<i>Джерело: ${RSS_SOURCE}</i> · #новини`;
}

// ---------- Що вважаємо топ-матчем ----------

const isUkrainianClub = (team) => UA_CLUB.test(name(team) || '');

function isBigMatch(m) {
  const code = m.competition?.code;
  if (code === 'UPL') return /Шахтар|Динамо/.test(name(m.homeTeam) + ' ' + name(m.awayTeam)); // у УПЛ — матчі грандів
  if (isUkrainianClub(m.homeTeam) || isUkrainianClub(m.awayTeam)) return true; // наші в єврокубках
  return BIG_CLUBS.has(m.homeTeam.id) && BIG_CLUBS.has(m.awayTeam.id);
}

const isGoal = (e) => e.type === 'Goal' && e.detail !== 'Missed Penalty';
const minute = (e) => `${e.time.elapsed}${e.time.extra ? '+' + e.time.extra : ''}'`;

async function tryEvents(m) {
  if (!process.env.API_FOOTBALL_KEY || budgetLeft() <= RESERVE) return { fixture: null, events: [] };
  try {
    return await getMatchEvents(m);
  } catch {
    return { fixture: null, events: [] };
  }
}

// ---------- Публікація ----------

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

  async function postPhoto(png, caption, channels = getChannels()) {
    let photo = new InputFile(png, 'post.png');
    for (const channel of channels) {
      try {
        const message = await bot.api.sendPhoto(channel.id, photo, { caption, parse_mode: 'HTML' });
        photo = message.photo.at(-1).file_id;
      } catch (error) {
        handleError(channel, error);
      }
    }
  }

  // Альбом з кількох карток, підпис — під першою
  async function postAlbum(pngs, caption, channels = getChannels()) {
    if (pngs.length === 1) return postPhoto(pngs[0], caption, channels);
    const build = (sources) =>
      sources.map((src, i) => InputMediaBuilder.photo(src, i === 0 ? { caption, parse_mode: 'HTML' } : {}));
    let media = build(pngs.map((png, i) => new InputFile(png, `card${i}.png`)));
    for (const channel of channels) {
      try {
        const messages = await bot.api.sendMediaGroup(channel.id, media);
        media = build(messages.map((m) => m.photo.at(-1).file_id));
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
    if (today) parts.push('📅 Матчі сьогодні (час київський)');
    if (finished.length) parts.push(`🏁 Учорашні результати: ${finished.length}`);
    await postAlbum(pngs, `☀️ <b>Доброго ранку!</b>\n${parts.join('\n')}\n\n#анонс #результати`, channels);
    return true;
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
    await postPhoto(png, `${caption}\n\n${tags.join(' ')}`);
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
    await postPhoto(png, caption);
  }

  // 📰 Добірка новин
  async function postNews(state, channels) {
    const seen = new Set(state.seenNews || []);
    const picked = pickNews(await fetchNews(), seen);
    if (picked.length < 3) return false; // мало нового — краще пропустити
    const png = await renderNewsCard({
      items: picked.map((n) => ({ title: n.title, ukrainian: n.ukrainian, time: new Date(n.time).toLocaleTimeString('uk-UA', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) })),
      source: RSS_SOURCE,
      dateLabel: new Date().toLocaleDateString('uk-UA', { timeZone: TZ, day: 'numeric', month: 'long' }),
    });
    state.seenNews = [...picked.map((n) => n.link), ...(state.seenNews || [])].slice(0, 300);
    save();
    await postPhoto(png, newsCaption(picked), channels);
    return true;
  }

  // 🔥 Найгарячіша свіжа новина окремим постом. maxAge — наскільки старою може бути
  async function postHot(state, channels, maxAge = HOUR) {
    const seen = new Set(state.seenNews || []);
    const now = Date.now();
    const best = (await fetchNews())
      .filter((n) => n.title && n.link && !seen.has(n.link) && now - n.time < maxAge)
      .map((n) => ({ ...n, hot: hotInfo(n) }))
      .filter((n) => n.hot)
      .sort((a, b) => b.hot.score - a.hot.score || b.time - a.time)[0];
    if (!best) return false;

    state.seenNews = [best.link, ...(state.seenNews || [])].slice(0, 300); // і в добірку вже не потрапить
    save();
    const tags = ['#гаряче', best.hot.ukrainian ? '#українці' : null, best.hot.tag === 'ТРАНСФЕР' ? '#трансфери' : null].filter(Boolean);
    const body =
      (best.description ? `${escape(best.description.slice(0, 600))}\n\n` : '') +
      `<a href="${escape(best.link)}">Читати на ${RSS_SOURCE}</a> · ${tags.join(' ')}`;

    // Є фото в статті — публікуємо з великим прев'ю посилання: Telegram сам покаже фото
    // статті над текстом разом із назвою сайту (фото лишається за першоджерелом)
    if (await articleImage(best.link)) {
      const text = `🔥 <b>ГАРЯЧЕ · ${best.hot.tag}</b>\n\n<b>${escape(best.title)}</b>\n\n${body}`;
      await postText(text, { url: best.link, prefer_large_media: true, show_above_text: true }, channels);
      return true;
    }

    // Фото в статті немає — наша картка з фото гравця
    const time = new Date(best.time).toLocaleTimeString('uk-UA', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const png = await renderHotCard({
      title: best.title,
      description: best.description,
      tag: best.hot.tag,
      time,
      source: RSS_SOURCE,
      photoUrl: await playerPhoto(best.hot.star),
    });
    await postPhoto(png, `🔥 <b>${escape(best.title)}</b>\n\n${body}`, channels);
    return true;
  }

  async function postText(text, link_preview_options, channels = getChannels()) {
    for (const channel of channels) {
      try {
        await bot.api.sendMessage(channel.id, text, { parse_mode: 'HTML', link_preview_options });
      } catch (error) {
        handleError(channel, error);
      }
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

      // Каналів немає — лише позначаємо завершені матчі, щоб новий канал не отримав старе
      const matches = (await getMatchesAround()).filter((m) => OUR_LEAGUES.has(m.competition?.code));

      // ☀️ Ранковий пост
      if (channels.length && hour === MORNING_HOUR && state.morningDay !== today) {
        state.morningDay = today;
        save();
        await morning(channels);
      }

      // 🏁 Результати топ-матчів
      if (state.bigDay !== today) [state.bigDay, state.bigCount] = [today, 0];
      for (const m of matches) {
        if (m.status !== 'FINISHED' || state.results[m.id]) continue;
        state.results[m.id] = now;
        const fresh = now - Date.parse(m.utcDate) < 4 * HOUR; // після перезапуску старе не постимо
        if (!channels.length || !fresh || !awake(hour) || !isBigMatch(m) || state.bigCount >= MAX_BIG_RESULTS) continue;
        state.bigCount++;
        save();
        await postResult(m);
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
          await postTable(code, matchday);
        }
      }

      // 🔥 Гарячі новини: перевіряємо RSS раз на 10 хв
      if (state.hotDay !== today) [state.hotDay, state.hotCount] = [today, 0];
      if (
        channels.length && awake(hour) && hour !== 0 &&
        state.hotCount < HOT_PER_DAY &&
        now - (state.lastHot || 0) > HOT_GAP &&
        now - (state.hotCheck || 0) > 10 * MINUTE
      ) {
        state.hotCheck = now;
        if (await postHot(state, channels)) {
          state.hotCount++;
          state.lastHot = now;
        }
      }

      // 📰 Новини за розкладом
      const slot = `${today}:${hour}`;
      if (channels.length && NEWS_HOURS.includes(hour) && state.newsSlot !== slot) {
        state.newsSlot = slot;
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

  setInterval(check, 2 * MINUTE);
  setTimeout(check, 20 * 1000); // перша перевірка — коли бот трохи «прогріється»
  console.log('📣 Автопости в канали увімкнено');

  // Для /channeltest: одразу ранковий пост і новини в канали цієї людини
  return {
    postTable, // для перевірки вручну
    postResult,
    async postNow(channels) {
      const state = newsState();
      const results = [];
      results.push((await morning(channels)) ? '☀️ анонс і результати' : '☀️ сьогодні й учора матчів не було');
      results.push((await postHot(state, channels, 12 * HOUR)) ? '🔥 гаряча новина' : '🔥 гарячих новин зараз немає');
      results.push((await postNews(state, channels)) ? '📰 новини' : '📰 свіжих новин замало');
      return results;
    },
  };
}
