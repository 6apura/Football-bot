// 🎬 Офіційні відеоогляди матчів. Ліги самі викладають огляди на YouTube, а бот лише
// дає посилання: Telegram показує відео прямо в пості. Самі відео не завантажуємо й не копіюємо.
//
// Стрічка нових відео каналу (youtube.com/feeds/videos.xml) — публічна, без ключів.
// АПЛ і УЄФА офіційних оглядів на YouTube не викладають (права в телеканалів), тому їх тут немає.
// Новий канал: id з адреси youtube.com/channel/UC… і слово, яким позначено огляд у назві відео.

export const HIGHLIGHT_FEEDS = {
  PD: { channel: 'UCTv-XvfzLX3i4IGWAm4sbmA', mark: /resumen|highlights/i }, // LALIGA EA SPORTS
  BL1: { channel: 'UC6UL29enLNe4mqwTfAyeNuw', mark: /highlights/i }, // Bundesliga
  SA: { channel: 'UCBJeMCIeLQos7wacox4hmLQ', mark: /highlights|sintesi/i }, // Serie A
};

// Не огляд свіжого матчу: архів, молодь, друга ліга, жінки, трансляції, прев'ю, пресконференції
const NOT_FRESH = /classic|primavera|bundesliga 2|2\. bundesliga|women|femenin|frauen|\blive\b|previa|preview|rueda de prensa|press conference|best of|all round|matchday \d+ highlights/i;
const MAX_AGE = 36 * 60 * 60 * 1000; // огляд шукаємо до півтори доби після початку матчу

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

// "Atlético de Madrid" → "atletico de madrid"
const normalize = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Службові слова назв клубів: самі по собі команду не визначають
const STOP = new Set(['fc', 'cf', 'ud', 'sc', 'ac', 'as', 'ssc', 'us', 'afc', 'rcd', 'sv', 'vfb', 'vfl', 'tsg', 'bv', 'rc', 'cd', 'sd', 'ca', 'club', 'calcio', 'de', 'del', 'la', 'real', 'united', 'city', 'borussia', 'sporting', '1', '04', '05', '1899', '1909', '1846', '1907', '1913']);

export function teamMatches(team, title) {
  const words = new Set(normalize(title).split(' '));
  const names = [team.shortNameEn, team.nameEn, team.shortName, team.name].map(normalize).filter(Boolean);
  if (names.some((n) => ` ${normalize(title)} `.includes(` ${n} `))) return true;
  const keys = names.flatMap((n) => n.split(' ')).filter((w) => w.length >= 3 && !STOP.has(w));
  return keys.some((w) => words.has(w));
}

// Огляд саме цього матчу: обидві команди в назві, позначка огляду, вийшов після стартового свистка
export function findHighlight(match, videos) {
  const feed = HIGHLIGHT_FEEDS[match.competition?.code];
  if (!feed) return null;
  const kickoff = Date.parse(match.utcDate);
  return (
    videos.find(
      (v) =>
        feed.mark.test(v.title) &&
        !NOT_FRESH.test(v.title) &&
        v.time > kickoff &&
        v.time - kickoff < MAX_AGE &&
        teamMatches(match.homeTeam, v.title) &&
        teamMatches(match.awayTeam, v.title)
    ) || null
  );
}

// Завершені матчі, огляди яких ще можуть з'явитися
export const awaitingHighlight = (m, now = Date.now()) =>
  m.status === 'FINISHED' && !!HIGHLIGHT_FEEDS[m.competition?.code] && now - Date.parse(m.utcDate) < MAX_AGE;

export async function fetchFeed(code) {
  const feed = HIGHLIGHT_FEEDS[code];
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${feed.channel}`, {
    signal: AbortSignal.timeout(15 * 1000),
  });
  if (!res.ok) throw new Error(`YouTube ${code}: HTTP ${res.status}`);
  return parseYouTubeFeed(await res.text());
}
