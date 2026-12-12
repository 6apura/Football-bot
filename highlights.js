// 🎬 Офіційні відеоогляди матчів. Бот лише дає посилання на YouTube: Telegram показує відео прямо
// в пості. Самі відео не завантажуємо й не копіюємо.
//
// Спершу шукаємо огляд українською — на каналі MEGOGO СПОРТ (офіційний мовник в Україні: Ла Ліга,
// Серія A, Ліга 1, єврокубки…). Якщо за кілька годин українського немає — беремо офіційний огляд ліги.
// Стрічка нових відео каналу (youtube.com/feeds/videos.xml) — публічна, без ключів.
// Новий канал: id з адреси youtube.com/channel/UC… і слово, яким позначено огляд у назві відео.

export const HIGHLIGHT_FEEDS = [
  { key: 'megogo', channel: 'UCCKMcQ8NpxeEN0h8LLe-y6Q', mark: /огляд матчу/i, ukrainian: true }, // MEGOGO СПОРТ, усі ліги
  { key: 'PD', channel: 'UCTv-XvfzLX3i4IGWAm4sbmA', mark: /resumen|highlights/i, codes: ['PD'] }, // LALIGA EA SPORTS
  { key: 'BL1', channel: 'UC6UL29enLNe4mqwTfAyeNuw', mark: /highlights/i, codes: ['BL1'] }, // Bundesliga
  { key: 'SA', channel: 'UCBJeMCIeLQos7wacox4hmLQ', mark: /highlights|sintesi/i, codes: ['SA'] }, // Serie A
];

// Не огляд свіжого матчу: архів, молодь, друга ліга, жінки, трансляції, прев'ю, пресконференції,
// окремі тайми й голи, огляд цілого туру
const NOT_FRESH = /classic|primavera|bundesliga 2|2\. bundesliga|women|femenin|frauen|\blive\b|previa|preview|rueda de prensa|press conference|best of|all round|matchday \d+ highlights|\d тайм|трансляц|перший гол|огляд туру|жінк|U-?\d\d|молодіжн|юнацьк/i;
const MAX_AGE = 36 * 60 * 60 * 1000; // огляд шукаємо до півтори доби після початку матчу
const FOREIGN_AFTER = 4 * 60 * 60 * 1000; // іноземний огляд — лише якщо українського немає 4 год від стартового свистка

const feedsFor = (code) => HIGHLIGHT_FEEDS.filter((f) => !f.codes || f.codes.includes(code));

const decode = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// Atom-стрічка YouTube → [{ id, title, url, time }]
export function parseYouTubeFeed(xml) {
  return xml
    .split('<entry>')
    .slice(1)
    .map((entry) => {
      const id = entry.match(/<yt:videoId>([^<]+)</)?.[1];
      const title = entry.match(/<title>([^<]*)</)?.[1];
      const time = Date.parse(entry.match(/<published>([^<]+)</)?.[1] || '');
      if (!id || !title || !time) return null;
      return { id, title: decode(title), url: `https://www.youtube.com/watch?v=${id}`, time };
    })
    .filter(Boolean);
}

// "Atlético de Madrid" → "atletico de madrid", "Кам'янець-Подільський" → "камянець подільський"
const normalize = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/['’ʼ`]/g, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9а-яієґ]+/g, ' ')
    .trim();

// Службові слова назв клубів: самі по собі команду не визначають
const STOP = new Set([
  'fc', 'cf', 'ud', 'sc', 'ac', 'as', 'ssc', 'us', 'afc', 'rcd', 'sv', 'vfb', 'vfl', 'tsg', 'bv', 'rc', 'cd', 'sd', 'ca',
  'club', 'calcio', 'de', 'del', 'la', 'real', 'united', 'city', 'borussia', 'sporting', '1', '04', '05', '1899', '1909', '1846', '1907', '1913',
  'фк', 'реал', 'юнаитед', 'сіті', 'ман', 'боруссія', 'динамо', 'спортинг', 'атлетик', 'олімпік',
]);

export function teamMatches(team, title) {
  const text = ` ${normalize(title)} `;
  const words = new Set(text.trim().split(' '));
  const names = [team.shortName, team.name, team.shortNameEn, team.nameEn].map(normalize).filter(Boolean);
  if (names.some((n) => text.includes(` ${n} `))) return true;
  const keys = names.flatMap((n) => n.split(' ')).filter((w) => w.length >= 3 && !STOP.has(w));
  return keys.some((w) => words.has(w));
}

// Огляд саме цього матчу: обидві команди в назві, позначка огляду, вийшов після стартового свистка.
// videos — { [feed.key]: відео }. Українська стрічка перша; іноземну беремо, якщо українського довго немає
export function findHighlight(match, videos, now = Date.now()) {
  const kickoff = Date.parse(match.utcDate);
  for (const feed of feedsFor(match.competition?.code)) {
    if (!feed.ukrainian && now - kickoff < FOREIGN_AFTER) continue;
    const found = (videos[feed.key] || []).find(
      (v) =>
        feed.mark.test(v.title) &&
        !NOT_FRESH.test(v.title) &&
        v.time > kickoff &&
        v.time - kickoff < MAX_AGE &&
        teamMatches(match.homeTeam, v.title) &&
        teamMatches(match.awayTeam, v.title)
    );
    if (found) return { ...found, ukrainian: !!feed.ukrainian };
  }
  return null;
}

// Завершені матчі, огляди яких ще можуть з'явитися
export const awaitingHighlight = (m, now = Date.now()) => m.status === 'FINISHED' && now - Date.parse(m.utcDate) < MAX_AGE;

// Які стрічки потрібні для матчу
export const feedKeysFor = (m) => feedsFor(m.competition?.code).map((f) => f.key);

export async function fetchFeed(key) {
  const feed = HIGHLIGHT_FEEDS.find((f) => f.key === key);
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${feed.channel}`, {
    signal: AbortSignal.timeout(15 * 1000),
  });
  if (!res.ok) throw new Error(`YouTube ${key}: HTTP ${res.status}`);
  return parseYouTubeFeed(await res.text());
}
