// Порівняння двох команд і оцінка шансів на перемогу.
//
// Як рахуємо шанси (модель Пуассона — класика футбольної аналітики):
// 1. Для кожної команди беремо останні 10 матчів: скільки вона забиває і пропускає за гру.
// 2. Очікувані голи команди A = середнє по лізі × сила атаки A × слабкість захисту B.
// 3. Кількість голів у футболі добре описується розподілом Пуассона, тож рахуємо
//    ймовірність кожного рахунку (0:0, 1:0, 2:1, ...) і складаємо їх у П1 / нічия / П2.

import { getSeasonResults, getTeamMatches, getHeadToHead, getStandings, LEAGUES } from './football.js';

const LEAGUE_AVG = 1.4; // приблизно стільки голів забиває одна команда за матч у топ-лігах
const LAST_MATCHES = 10;
const HOME_BONUS = 1.12; // господарі в середньому забивають помітно більше
const AWAY_PENALTY = 0.9;
// Скільки "уявних середніх матчів" додаємо до реальних, щоб прогноз не стрибав від випадковостей
const PRIOR_GAMES = 5;

// Статистика команди за останні матчі
export function teamStats(teamId, matches) {
  const recent = matches.slice(-LAST_MATCHES);
  let wins = 0, draws = 0, losses = 0, scored = 0, conceded = 0;
  const form = [];

  for (const m of recent) {
    const isHome = m.homeTeam.id === teamId;
    const our = isHome ? m.score.fullTime.home : m.score.fullTime.away;
    const their = isHome ? m.score.fullTime.away : m.score.fullTime.home;
    scored += our;
    conceded += their;
    if (our > their) { wins++; form.push('W'); }
    else if (our < their) { losses++; form.push('L'); }
    else { draws++; form.push('D'); }
  }

  const games = recent.length;
  return {
    games,
    wins,
    draws,
    losses,
    points: wins * 3 + draws,
    pointsPerGame: games ? (wins * 3 + draws) / games : 0,
    scoredPerGame: games ? scored / games : 0,
    concededPerGame: games ? conceded / games : 0,
    // Для моделі "підтягуємо" до середнього, щоб 2-3 матчі не давали дивних цифр
    attack: (scored + LEAGUE_AVG * PRIOR_GAMES) / (games + PRIOR_GAMES) / LEAGUE_AVG,
    defence: (conceded + LEAGUE_AVG * PRIOR_GAMES) / (games + PRIOR_GAMES) / LEAGUE_AVG,
    form: form.slice(-5), // від старшого матчу до свіжого
  };
}

// Ймовірність, що команда заб'є рівно k голів, якщо в середньому забиває lambda
function poisson(k, lambda) {
  let factorial = 1;
  for (let i = 2; i <= k; i++) factorial *= i;
  return (Math.exp(-lambda) * lambda ** k) / factorial;
}

// home: 'A' | 'B' | null (нейтральне поле, якщо матчу між ними немає в розкладі)
export function predict(a, b, home) {
  const clamp = (x) => Math.min(Math.max(x, 0.2), 4);
  let goalsA = LEAGUE_AVG * a.attack * b.defence;
  let goalsB = LEAGUE_AVG * b.attack * a.defence;
  if (home === 'A') { goalsA *= HOME_BONUS; goalsB *= AWAY_PENALTY; }
  if (home === 'B') { goalsB *= HOME_BONUS; goalsA *= AWAY_PENALTY; }
  goalsA = clamp(goalsA);
  goalsB = clamp(goalsB);

  let winA = 0, draw = 0, winB = 0;
  let likely = { a: 0, b: 0, p: 0 };
  for (let x = 0; x <= 10; x++) {
    for (let y = 0; y <= 10; y++) {
      const p = poisson(x, goalsA) * poisson(y, goalsB);
      if (x > y) winA += p;
      else if (x < y) winB += p;
      else draw += p;
      if (p > likely.p) likely = { a: x, b: y, p };
    }
  }

  // Округлюємо так, щоб у сумі було рівно 100%
  const total = winA + draw + winB;
  const pctA = Math.round((winA / total) * 100);
  const pctDraw = Math.round((draw / total) * 100);
  return {
    winA: pctA,
    draw: pctDraw,
    winB: 100 - pctA - pctDraw,
    goalsA,
    goalsB,
    likelyScore: `${likely.a}:${likely.b}`,
  };
}

// Місце команди в її національній лізі
async function leaguePosition(team) {
  if (!team.leagueCode) return null;
  const table = await getStandings(team.leagueCode);
  const row = table.find((r) => r.team.id === team.id);
  return row ? { position: row.position, league: team.leagueCode, points: row.points } : null;
}

export async function compareTeams(teamA, teamB) {
  const [resultsA, resultsB, scheduleA] = await Promise.all([
    getSeasonResults(teamA.id),
    getSeasonResults(teamB.id),
    getTeamMatches(teamA.id),
  ]);
  const [posA, posB] = await Promise.all([leaguePosition(teamA), leaguePosition(teamB)]);

  const isBetween = (m) =>
    (m.homeTeam.id === teamA.id && m.awayTeam.id === teamB.id) ||
    (m.homeTeam.id === teamB.id && m.awayTeam.id === teamA.id);

  // Чи є найближчий матч між ними — тоді знаємо, хто вдома
  const nextMatch = scheduleA.upcoming.find(isBetween) || null;
  const home = nextMatch ? (nextMatch.homeTeam.id === teamA.id ? 'A' : 'B') : null;

  // Особисті зустрічі: API шукає їх за id будь-якого матчу між командами
  const anyMatch = nextMatch || [...resultsA].reverse().find(isBetween);
  let headToHead = [];
  if (anyMatch) {
    try {
      // Найсвіжіші 5 — першими (API віддає їх у різному порядку)
      headToHead = (await getHeadToHead(anyMatch.id))
        .filter((m) => m.status === 'FINISHED')
        .sort((a, b) => new Date(b.utcDate) - new Date(a.utcDate))
        .slice(0, 5);
    } catch {
      headToHead = []; // не критично, порівняння покажемо й без цього
    }
  }

  const statsA = teamStats(teamA.id, resultsA);
  const statsB = teamStats(teamB.id, resultsB);

  return {
    teamA,
    teamB,
    statsA,
    statsB,
    posA,
    posB,
    nextMatch,
    headToHead,
    prediction: predict(statsA, statsB, home),
    leagueNames: LEAGUES,
  };
}
