// 🇺🇦 «Українці в Європі»: хто скільки зіграв, забив і віддав за тиждень.
//
// Безкоштовний API-Football дає статистику гравців лише за вчорашні/сьогоднішні матчі,
// тож щоранку збираємо вчорашнє (2–5 запитів), а в понеділок публікуємо підсумок тижня.
// Клуб гравця беремо з TheSportsDB (там його оновлюють після трансферів), а коли знайшли
// гравця в матчі — запам'ятовуємо id його команди в API-Football.

import { findPlayer } from './players.js';
import { getFixturesOnDate, getFixturePlayers, budgetLeft } from './lineups.js';
import { getAllTeams } from './football.js';

// [як пишемо українською, як шукати в TheSportsDB, як API-Football пише прізвище]
export const LEGIONNAIRES = [
  ['Довбик', 'Dovbyk', /dovbyk/i],
  ['Забарний', 'Zabarnyi', /zabarn/i],
  ['Ярмолюк', 'Yarmoliuk', /yarmol[iy]uk/i],
  ['Міколенко', 'Mykolenko', /mykolenko/i],
  ['Ціганков', 'Tsygankov', /tsygankov|tsyhankov/i],
  ['Ванат', 'Vanat', /vanat/i],
  ['Лунін', 'Lunin', /lunin/i],
  ['Зінченко', 'Zinchenko', /zinchenko/i],
  ['Судаков', 'Sudakov', /sudakov/i],
  ['Трубін', 'Trubin', /trubin/i],
  ['Малиновський', 'Malinovskyi', /malinovsk/i],
  ['Мудрик', 'Mudryk', /mudryk/i],
  ['Яремчук', 'Yaremchuk', /yaremchuk/i],
  ['Бондар', 'Valeriy Bondar', /bondar/i],
];

const RESERVE = 45; // збираємо, лише коли запитів API-Football ще вдосталь
const MAX_FIXTURES = 8;
const FINISHED = new Set(['FT', 'AET', 'PEN']);

// Понеділок тижня (за Києвом) для дати "2026-12-07"
export function weekKey(isoDate) {
  const d = new Date(isoDate + 'T12:00:00Z');
  const shift = (d.getUTCDay() + 6) % 7; // пн = 0
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

const words = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !['club', 'football', 'calcio', 'sad'].includes(w));

// "Paris SG" ↔ "Paris Saint Germain": усі значущі слова коротшої назви є в довшій
export function sameClub(a, b) {
  const [x, y] = [words(a), words(b)].sort((p, q) => p.length - q.length);
  return x.length > 0 && x.every((w) => y.includes(w));
}

// Англійська назва з API-Football → наша українська (якщо клуб є в наших лігах)
async function uaClubName(enName) {
  try {
    const team = (await getAllTeams()).find((t) => sameClub(enName, t.shortNameEn || t.nameEn || '') || sameClub(enName, t.nameEn || ''));
    return team ? team.shortName || team.name : enName;
  } catch {
    return enName;
  }
}

// Клуб гравця за TheSportsDB (не чекаємо довше 20 с)
async function clubOf(search) {
  const found = await Promise.race([findPlayer(search), new Promise((r) => setTimeout(() => r(null), 20000))]).catch(() => null);
  return found?.player?.strTeam || null;
}

// Збирає статистику українців за день (isoDate — дата матчів за UTC). Повертає кількість записів
export async function collectDay(state, isoDate) {
  if (!process.env.API_FOOTBALL_KEY || budgetLeft() < RESERVE) return 0;
  state.uaTeams ??= {}; // { "Довбик": id команди в API-Football }
  state.uaWeek ??= {};

  const fixtures = (await getFixturesOnDate(isoDate)).filter((f) => FINISHED.has(f.fixture.status.short));
  if (!fixtures.length) return 0;

  // Які матчі цікаві: де грає клуб когось із наших
  const clubs = [];
  for (const [ua, search] of LEGIONNAIRES) clubs.push([ua, state.uaTeams[ua], await clubOf(search)]);
  const relevant = fixtures.filter((f) =>
    clubs.some(([, teamId, club]) =>
      [f.teams.home, f.teams.away].some((t) => t.id === teamId || (club && sameClub(club, t.name)))
    )
  );

  const week = (state.uaWeek[weekKey(isoDate)] ??= {});
  let added = 0;
  for (const f of relevant.slice(0, MAX_FIXTURES)) {
    if (budgetLeft() < RESERVE) break;
    let teams;
    try {
      teams = await getFixturePlayers(f.fixture.id);
    } catch (error) {
      console.error('Статистика українців недоступна:', error.message);
      break;
    }
    for (const block of teams) {
      const isHome = block.team.id === f.teams.home.id;
      const opponent = isHome ? f.teams.away : f.teams.home;
      for (const p of block.players) {
        const who = LEGIONNAIRES.find(([, , re]) => re.test(p.player.name));
        if (!who) continue;
        const [ua] = who;
        state.uaTeams[ua] = block.team.id;
        const s = p.statistics?.[0] || {};
        const minutes = s.games?.minutes || 0;
        const list = (week[ua] ??= []);
        if (list.some((x) => x.fixture === f.fixture.id)) continue;
        list.push({
          fixture: f.fixture.id,
          date: isoDate,
          team: await uaClubName(block.team.name),
          teamLogo: block.team.logo,
          opponent: await uaClubName(opponent.name),
          score: isHome ? `${f.goals.home}:${f.goals.away}` : `${f.goals.away}:${f.goals.home}`,
          minutes,
          goals: s.goals?.total || 0,
          assists: s.goals?.assists || 0,
          rating: Number(s.games?.rating) || null,
          photo: p.player.photo,
        });
        added++;
      }
    }
  }

  // Зберігаємо лише два останні тижні
  for (const key of Object.keys(state.uaWeek).sort().slice(0, -2)) delete state.uaWeek[key];
  return added;
}

// Підсумок тижня: [{ ua, photo, team, teamLogo, apps, minutes, goals, assists, rating, matches }]
export function weekSummary(week = {}) {
  return Object.entries(week)
    .map(([ua, list]) => {
      const played = list.filter((x) => x.minutes > 0);
      const ratings = played.map((x) => x.rating).filter(Boolean);
      const last = list.at(-1);
      return {
        ua,
        photo: last.photo,
        team: last.team,
        teamLogo: last.teamLogo,
        apps: played.length,
        minutes: played.reduce((s, x) => s + x.minutes, 0),
        goals: list.reduce((s, x) => s + x.goals, 0),
        assists: list.reduce((s, x) => s + x.assists, 0),
        rating: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null,
        matches: list,
      };
    })
    .filter((r) => r.apps > 0)
    .sort((a, b) => b.goals + b.assists - (a.goals + a.assists) || (b.rating || 0) - (a.rating || 0) || b.minutes - a.minutes);
}
