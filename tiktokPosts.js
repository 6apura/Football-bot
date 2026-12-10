// 🎬 Додаткові каруселі для TikTok: результати вчора, вікторина, бомбардири.
// Кожна функція повертає { title, slides | video, caption } або null, якщо сьогодні немає з чого робити.
// video: true — те саме відео в MP4; клуби й ліга там інші, ніж у каруселі того ж дня.

import { getMatchesAround, getAllTeams, getScorers } from './football.js';
import { renderTikTokResults, renderTikTokQuiz, renderTikTokScorers } from './cards.js';
import { BIG_CLUBS, matchWeight, isUkrainianClub, cleanLeague, hashtag } from './news.js';

const DAY = 24 * 60 * 60 * 1000;
const CHANNEL = 'third_half_ua';
const TZ = 'Europe/Kyiv'; // у TikTok нас бачать переважно з України
const SCORER_LEAGUES = ['PL', 'PD', 'SA', 'BL1', 'FL1'];

const name = (team) => team.shortName || team.name;
const kyivDay = (date) => new Date(date).toLocaleDateString('sv-SE', { timeZone: TZ });
const dayLabel = (date) => new Date(date).toLocaleDateString('uk-UA', { timeZone: TZ, day: 'numeric', month: 'long' });
const leagueName = (code) => cleanLeague(code).split('—').pop().trim();
const dayNumber = (now) => Math.floor(Date.parse(kyivDay(now)) / DAY);
const tags = (...list) => [...new Set(list)].filter((t) => t.length > 1).join(' ');

// Картинки або відео з тих самих даних (tiktokVideo.js підключаємо, лише коли він потрібен)
const media = async (video, slides, videoFn, data) =>
  video ? { video: await (await import('./tiktokVideo.js'))[videoFn](data) } : { slides: await slides(data) };

// Вчорашні матчі від найцікавішого. Серед рівних — де забили більше; перемога українського клубу — першою
export function pickResults(matches, now = Date.now(), limit = 8) {
  const yesterday = kyivDay(now - DAY);
  const value = (m) => {
    const { home, away } = m.score.fullTime;
    const uaWon = (isUkrainianClub(m.homeTeam) && home > away) || (isUkrainianClub(m.awayTeam) && away > home);
    return matchWeight(m) + (home + away) / 10 + (uaWon && m.competition?.code !== 'UPL' ? 20 : 0);
  };
  return matches
    .filter((m) => m.status === 'FINISHED' && cleanLeague(m.competition?.code) && m.score?.fullTime?.home != null && kyivDay(m.utcDate) === yesterday)
    .sort((a, b) => value(b) - value(a))
    .slice(0, limit);
}

export async function buildResults(now = Date.now()) {
  const [main, ...others] = pickResults(await getMatchesAround(), now);
  if (!main) return null;
  const { home, away } = main.score.fullTime;
  return {
    title: 'Результати вчора',
    slides: await renderTikTokResults({ main, others, league: leagueName(main.competition.code), dateLabel: dayLabel(main.utcDate), channel: CHANNEL }),
    caption:
      `${name(main.homeTeam)} ${home}:${away} ${name(main.awayTeam)} 🔥\nЯкий результат здивував найбільше? Пиши 👇\n\n` +
      tags('#футбол', hashtag(name(main.homeTeam)), hashtag(name(main.awayTeam)), hashtag(leagueName(main.competition.code)), '#результати'),
  };
}

// Три клуби на день: два великі й один менш очевидний. Дата визначає вибір, тож повторний запуск дає те саме,
// а сусідні дні — різне
export function pickQuizTeams(teams, now = Date.now(), video = false) {
  const clubs = teams.filter((t) => t.crest && ['PL', 'PD', 'SA', 'BL1', 'FL1'].includes(t.leagueCode)).sort((a, b) => a.id - b.id);
  const big = clubs.filter((t) => BIG_CLUBS.has(t.id));
  const rest = clubs.filter((t) => !BIG_CLUBS.has(t.id));
  if (big.length < 2 || !rest.length) return [];
  const day = dayNumber(now);
  const first = (day * 2 + (video ? 5 : 0)) % big.length;
  return [big[first], big[(first + (video ? 3 : 1)) % big.length], rest[(day * 7 + (video ? Math.floor(rest.length / 2) : 0)) % rest.length]];
}

export async function buildQuiz(now = Date.now(), video = false) {
  const teams = pickQuizTeams(await getAllTeams(), now, video);
  if (!teams.length) return null;
  return {
    title: 'Вікторина — вгадай клуб',
    ...(await media(video, renderTikTokQuiz, 'renderQuizVideo', { teams, channel: CHANNEL })),
    caption: `Вгадаєш усі ${teams.length} клуби за розмитою емблемою? 👀\nПиши свій результат у коментарях 👇\n\n${tags('#футбол', '#вікторина', '#вгадайклуб', '#футбольнавікторина', '#тест')}`,
  };
}

export const pickTopScorers = (scorers) =>
  [...scorers].sort((a, b) => b.goals - a.goals || (b.assists || 0) - (a.assists || 0) || a.playedMatches - b.playedMatches).slice(0, 5);

export async function buildScorers(now = Date.now(), video = false) {
  const code = SCORER_LEAGUES[(dayNumber(now) + (video ? 2 : 0)) % SCORER_LEAGUES.length]; // щодня інша ліга
  const scorers = pickTopScorers(await getScorers(code));
  if (scorers.length < 5) return null;
  const league = leagueName(code);
  return {
    title: `Бомбардири — ${league}`,
    ...(await media(video, renderTikTokScorers, 'renderScorersVideo', { scorers, league, dateLabel: `станом на ${dayLabel(now)}`, channel: CHANNEL })),
    caption: `Топ-5 бомбардирів: ${league} ⚽\nХто буде першим у кінці сезону? Пиши 👇\n\n${tags('#футбол', hashtag(league), '#бомбардир', '#топ5', '#голи')}`,
  };
}
