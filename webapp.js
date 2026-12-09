// 📱 Telegram Mini App: застосунок усередині Telegram (таблиці, матчі, live, мій профіль).
//
// Працює в тому ж процесі, що й бот: невеликий вебсервер віддає сторінку webapp/index.html
// і дані в JSON. На Railway адреса береться з RAILWAY_PUBLIC_DOMAIN (Settings → Networking →
// Generate Domain) або з WEBAPP_URL. Без адреси застосунок просто вимкнений.
//
// Дані про футбол — відкриті (ті самі, що бот показує всім). Особистий профіль віддаємо лише
// з підписом Telegram (initData), який перевіряємо ключем бота — підробити його не можна.

import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  LEAGUES, getStandings, getScorers, getMatchesAround, getAllTeams, getMatch, getHeadToHead, getTeam, getTeamMatches, getLiveMatches,
} from './football.js';
import { recentLiveFixtures, matchForFixture, getMatchDetails, budgetLeft } from './lineups.js';
import { MENU_LEAGUES, renderStandingsCard, renderTeamCard, renderLiveCard, toJpeg } from './cards.js';
import { userProfile, predictionSplit } from './db.js';

const PAGE = path.join(import.meta.dirname, 'webapp', 'index.html');
const FONTS = path.join(import.meta.dirname, 'assets', 'fonts');
const MINUTE = 60 * 1000;

export function webAppUrl() {
  if (process.env.WEBAPP_URL) return process.env.WEBAPP_URL.replace(/\/$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  return null;
}

// Перевірка initData за документацією Telegram: HMAC-SHA256 з ключем від токена бота.
// Повертає користувача ({ id, first_name, ... }) або null
export function checkInitData(initData, token, maxAge = 24 * 60 * MINUTE) {
  if (!initData || !token) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheck = [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
  if (expected.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(hash))) return null;
  if (Date.now() - Number(params.get('auth_date')) * 1000 > maxAge) return null;
  try {
    return JSON.parse(params.get('user'));
  } catch {
    return null;
  }
}

// Компактний матч для сторінки
const team = (t) => ({ id: t.id, name: t.shortName || t.name, crest: t.crest || null });
function slimMatch(m, fixture) {
  const live = Boolean(fixture);
  return {
    id: m.id,
    utcDate: m.utcDate,
    status: live ? (['HT', 'BT'].includes(fixture.fixture.status.short) ? 'PAUSED' : 'IN_PLAY') : m.status,
    minute: live ? fixture.fixture.status.elapsed : null,
    league: m.competition?.code,
    leagueName: (LEAGUES[m.competition?.code] || m.competition?.name || '').replace(/^[^\p{L}]+/u, ''),
    home: team(m.homeTeam),
    away: team(m.awayTeam),
    score: live
      ? { home: fixture.goals.home ?? 0, away: fixture.goals.away ?? 0 }
      : { home: m.score?.fullTime?.home ?? null, away: m.score?.fullTime?.away ?? null },
  };
}

const OUR = new Set(Object.keys(LEAGUES));

// Матчі вчора/сьогодні/завтра. Рахунок матчів, що йдуть, — з тих самих live-даних, що й
// сповіщення (окремих запитів до API-Football застосунок не робить)
async function matches() {
  const list = (await getMatchesAround()).filter((m) => OUR.has(m.competition?.code));
  const fixtures = (await recentLiveFixtures({ every: 3 * MINUTE, reserve: 25 }).catch(() => null)) || [];
  const now = Date.now();
  const playing = list.filter((m) => m.status !== 'FINISHED' && now >= Date.parse(m.utcDate) && now - Date.parse(m.utcDate) < 150 * MINUTE);
  const live = new Map();
  for (const f of fixtures) {
    const ours = matchForFixture(f, playing);
    if (ours) live.set(ours.id, f);
  }
  return list.sort((a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate)).map((m) => slimMatch(m, live.get(m.id)));
}

async function standings(code) {
  const table = await getStandings(code);
  return table.map((r) => ({
    position: r.position,
    team: team(r.team),
    played: r.playedGames,
    won: r.won,
    draw: r.draw,
    lost: r.lost,
    gd: r.goalDifference,
    points: r.points,
  }));
}

async function scorers(code) {
  return (await getScorers(code)).map((s) => ({
    name: s.player.name,
    team: team(s.team),
    goals: s.goals ?? 0,
    assists: s.assists ?? 0,
  }));
}

async function profile(user) {
  const data = userProfile(user.id);
  const all = data.favorites.length ? await getAllTeams() : [];
  return {
    name: user.first_name,
    ...data,
    favorites: data.favorites.map((id) => all.find((t) => t.id === id)).filter(Boolean).map(team),
  };
}

// ---------- Сторінка матчу ----------

const DETAILS_RESERVE = 40; // запити API-Football, які лишаємо сповіщенням і командам бота

const STAT_LABELS = [
  ['Ball Possession', 'Володіння м’ячем'],
  ['expected_goals', 'Очікувані голи (xG)'],
  ['Total Shots', 'Удари'],
  ['Shots on Goal', 'Удари в площину'],
  ['Corner Kicks', 'Кутові'],
  ['Fouls', 'Фоли'],
  ['Offsides', 'Офсайди'],
  ['Yellow Cards', 'Жовті картки'],
  ['Red Cards', 'Червоні картки'],
  ['Passes %', 'Точність пасів'],
];

// Голи, картки, VAR (заміни не показуємо — так стрічка коротша й зрозуміліша)
function slimEvents(events, homeId) {
  return events
    .filter((e) => ['Goal', 'Card', 'Var'].includes(e.type))
    .map((e) => ({
      minute: e.time?.elapsed ?? null,
      extra: e.time?.extra ?? null,
      side: e.team?.id === homeId ? 'home' : 'away',
      type: e.type,
      detail: e.detail || '',
      player: e.player?.name || '',
      assist: e.type === 'Goal' ? e.assist?.name || '' : '',
    }));
}

function slimStatistics(statistics, homeId) {
  const home = statistics.find((s) => s.team?.id === homeId)?.statistics || [];
  const away = statistics.find((s) => s.team?.id !== homeId)?.statistics || [];
  const value = (list, type) => list.find((s) => s.type === type)?.value ?? null;
  return STAT_LABELS.map(([type, label]) => ({ label, home: value(home, type), away: value(away, type) })).filter(
    (row) => row.home !== null || row.away !== null
  );
}

function slimLineups(lineups, homeId) {
  return lineups
    .map((l) => ({
      side: l.team?.id === homeId ? 'home' : 'away',
      formation: l.formation || '',
      coach: l.coach?.name || '',
      players: (l.startXI || []).map(({ player }) => ({ number: player.number, name: player.name })),
    }))
    .sort((a, b) => (a.side === 'home' ? 0 : 1) - (b.side === 'home' ? 0 : 1));
}

async function matchPage(id) {
  const m = await getMatch(id);
  if (!m || !OUR.has(m.competition?.code)) return null;
  const now = Date.now();
  const kickoff = Date.parse(m.utcDate);
  const fixtures = (await recentLiveFixtures({ every: 3 * MINUTE, reserve: 25 }).catch(() => null)) || [];
  const playing = m.status !== 'FINISHED' && now >= kickoff && now - kickoff < 150 * MINUTE;
  const liveFixture = playing ? fixtures.find((f) => matchForFixture(f, [m])) : null;
  const match = slimMatch(m, liveFixture);
  match.venue = m.venue || null;
  match.matchday = m.matchday || null;
  match.referee = m.referees?.find((r) => r.type === 'REFEREE')?.name || null;

  const started = ['IN_PLAY', 'PAUSED', 'FINISHED'].includes(match.status) || Boolean(liveFixture);
  const live = match.status === 'IN_PLAY' || match.status === 'PAUSED';
  const page = { match, predictions: predictionSplit(m.id), events: [], statistics: [], lineups: [], h2h: [], details: false };

  // Події/статистика/склади — з API-Football (лише вчора–завтра і поки вистачає ліміту)
  const recent = now - kickoff < 2 * 24 * 60 * MINUTE;
  const soon = kickoff - now < 60 * MINUTE; // склади оголошують приблизно за годину
  if (process.env.API_FOOTBALL_KEY && recent && soon && budgetLeft() > DETAILS_RESERVE) {
    const freeEvents = liveFixture?.events; // live-дані часто вже містять події — без зайвого запиту
    const details = await getMatchDetails(m, {
      live,
      events: started && !freeEvents,
      statistics: match.status === 'FINISHED',
      lineups: true,
    }).catch((error) => {
      console.error('Mini App, деталі матчу:', error.message);
      return null;
    });
    if (details) {
      const homeId = details.fixture.teams.home.id;
      page.events = slimEvents(freeEvents || details.events, homeId);
      page.statistics = slimStatistics(details.statistics, homeId);
      page.lineups = slimLineups(details.lineups, homeId);
      page.details = true;
    }
  }

  // До матчу — особисті зустрічі (football-data, без ліміту API-Football)
  if (!started) {
    page.h2h = (await getHeadToHead(m.id).catch(() => []))
      .filter((h) => h.status === 'FINISHED')
      .sort((a, b) => Date.parse(b.utcDate) - Date.parse(a.utcDate))
      .slice(0, 5)
      .map((h) => ({
        utcDate: h.utcDate,
        home: team(h.homeTeam),
        away: team(h.awayTeam),
        score: { home: h.score?.fullTime?.home ?? null, away: h.score?.fullTime?.away ?? null },
      }));
  }
  return page;
}

// ---------- 🖼 Картки для inline-режиму ----------
// Telegram сам завантажує картинку за посиланням, тож віддаємо JPEG з нашого сервера.
// Посилання підписане ключем бота: малювати картки на замовлення сторонніх не будемо

const CARDS = {
  table: {
    ttl: 10 * MINUTE,
    valid: (arg) => Boolean(LEAGUES[arg]),
    async render(code) {
      const table = await getStandings(code);
      if (!table.length) throw new Error('таблиця недоступна');
      return renderStandingsCard({ leagueName: LEAGUES[code], code, table });
    },
  },
  team: {
    ttl: 10 * MINUTE,
    valid: (arg) => /^\d{1,9}$/.test(arg),
    async render(id) {
      const t = await getTeam(Number(id));
      return renderTeamCard(t, await getTeamMatches(t.id));
    },
  },
  live: {
    ttl: 2 * MINUTE,
    valid: (arg) => arg === 'now',
    render: async () => renderLiveCard(await getLiveMatches()),
  },
};

// Запит inline-режиму → ліга: «АПЛ», «ла ліга», «серія а», «ЛЧ», «упл»…
const LEAGUE_WORDS = {
  PL: /^(апл|епл|англ|прем[ʼ'’]?[єе]р|premier|epl|pl$)/,
  PD: /^(ла ?л[іи]га|laliga|la liga|[іи]сп|примера|pd$)/,
  BL1: /^(бундес|bundes|н[іе]м|bl1?$)/,
  SA: /^(сер[іи]я|serie|[іи]тал|sa$)/,
  FL1: /^(л[іи]га 1|ligue|франц|fl1?$|l1$)/,
  UPL: /^(упл|upl|укр)/,
  CL: /^(лч$|л[іи]га чемп|champions|ucl$|cl$)/,
  EL: /^(л[єе]$|л[іи]га [єе]вроп|europa|uel$|el$)/,
  ECL: /^(лк$|л[іи]га конф|conference|uecl$|ecl$)/,
};
export function leagueFromQuery(query) {
  const q = query.toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
  if (q.length < 2) return null;
  return Object.keys(LEAGUE_WORDS).find((code) => LEAGUE_WORDS[code].test(q)) || null;
}
export const isLiveQuery = (query) => /^(live|лайв|наживо|зараз|рахун|онлайн|матчі зараз)/i.test(query.trim());

const version = (kind) => Math.floor(Date.now() / CARDS[kind].ttl);
function sign(kind, arg, v) {
  const key = crypto.createHmac('sha256', 'inline-cards').update(process.env.BOT_TOKEN || '').digest();
  return crypto.createHmac('sha256', key).update(`${kind}/${arg}/${v}`).digest('hex').slice(0, 24);
}

// Адреса картки (нова кожні ttl хвилин — щоб Telegram не показував застарілу) або null без домену
export function cardUrl(kind, arg) {
  const base = webAppUrl();
  if (!base || !CARDS[kind]?.valid(String(arg))) return null;
  const v = version(kind);
  return `${base}/card/${kind}/${arg}.jpg?v=${v}&s=${sign(kind, arg, v)}`;
}

// Малює картку заздалегідь, щоб Telegram отримав її миттєво
export const warmCard = (kind, arg) => cached(`card:${kind}/${arg}`, CARDS[kind].ttl, async () => toJpeg(await CARDS[kind].render(arg), 82));

// Короткий кеш відповідей: багато відкриттів застосунку не перетворюються на багато запитів до API.
// Зберігаємо обіцянку — одночасні запити чекають на одне завантаження
const cache = new Map();
function cached(key, ttl, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.time < ttl) return hit.promise;
  const promise = load();
  cache.set(key, { promise, time: Date.now() });
  promise.catch(() => cache.get(key)?.promise === promise && cache.delete(key));
  if (cache.size > 500) for (const [k, v] of cache) if (Date.now() - v.time > 30 * MINUTE) cache.delete(k);
  return promise;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

export function startWebApp({ username = () => null } = {}) {
  const port = Number(process.env.PORT);
  if (!port) return null; // локально без PORT вебсервер не потрібен
  const leagues = MENU_LEAGUES.map(({ code, title, sub, logo, cup }) => ({ code, title, sub, logo, cup: Boolean(cup) }));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
      if (url.pathname === '/' || url.pathname === '/index.html') {
        return send(res, 200, fs.readFileSync(PAGE), 'text/html; charset=utf-8');
      }
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      // Шрифт — той самий Montserrat, що й на картках (лише ці три файли)
      const font = url.pathname.match(/^\/fonts\/(Montserrat-(?:Medium|Bold|ExtraBold)\.ttf)$/);
      if (font) {
        res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'public, max-age=604800' });
        return res.end(fs.readFileSync(path.join(FONTS, font[1])));
      }
      if (url.pathname === '/api/leagues') return send(res, 200, leagues);
      if (url.pathname === '/api/matches') return send(res, 200, await cached('matches', 30 * 1000, matches));
      if (url.pathname === '/api/standings' || url.pathname === '/api/scorers') {
        const code = url.searchParams.get('code');
        if (!LEAGUES[code]) return send(res, 400, { error: 'league' });
        const load = url.pathname === '/api/standings' ? standings : scorers;
        return send(res, 200, await cached(url.pathname + code, 5 * MINUTE, () => load(code)));
      }
      if (url.pathname === '/api/match') {
        const id = url.searchParams.get('id');
        if (!/^\d{1,12}$/.test(id || '')) return send(res, 400, { error: 'id' });
        const page = await cached(`match:${id}`, 2 * MINUTE, () => matchPage(Number(id)));
        return page ? send(res, 200, { ...page, bot: username() }) : send(res, 404, { error: 'not found' });
      }
      const card = url.pathname.match(/^\/card\/(table|team|live)\/(\w{1,12})\.jpg$/);
      if (card) {
        const [, kind, arg] = card;
        const v = url.searchParams.get('v') || '';
        const s = url.searchParams.get('s') || '';
        const expected = sign(kind, arg, v);
        // Підпис правильний і посилання не старше доби
        if (!CARDS[kind].valid(arg) || s.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)) ||
            Math.abs(version(kind) - Number(v)) * CARDS[kind].ttl > 24 * 60 * MINUTE) {
          return send(res, 403, { error: 'sign' });
        }
        const jpg = await warmCard(kind, arg);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': jpg.length, 'Cache-Control': 'public, max-age=600' });
        return res.end(jpg);
      }
      if (url.pathname === '/api/me') {
        const user = checkInitData(req.headers['x-init-data'], process.env.BOT_TOKEN);
        if (!user) return send(res, 401, { error: 'auth' });
        return send(res, 200, await profile(user));
      }
      return send(res, 404, { error: 'not found' });
    } catch (error) {
      console.error('Mini App:', error.message);
      return send(res, 500, { error: 'Дані тимчасово недоступні' });
    }
  });
  server.listen(port, () => console.log(`📱 Mini App: порт ${port}${webAppUrl() ? `, ${webAppUrl()}` : ' (адреси ще немає — Railway → Networking → Generate Domain)'}`));
  return server;
}
