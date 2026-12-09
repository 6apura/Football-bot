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
import { LEAGUES, getStandings, getScorers, getMatchesAround, getAllTeams } from './football.js';
import { recentLiveFixtures, matchForFixture } from './lineups.js';
import { MENU_LEAGUES } from './cards.js';
import { userProfile } from './db.js';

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

// Короткий кеш відповідей: багато відкриттів застосунку не перетворюються на багато запитів до API
const cache = new Map();
async function cached(key, ttl, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.time < ttl) return hit.data;
  const data = await load();
  cache.set(key, { data, time: Date.now() });
  return data;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

export function startWebApp() {
  const port = Number(process.env.PORT);
  if (!port) return null; // локально без PORT вебсервер не потрібен
  const leagues = MENU_LEAGUES.map(({ code, title, sub, logo, cup }) => ({ code, title, sub, logo, cup: Boolean(cup) }));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method !== 'GET') return send(res, 405, { error: 'method' });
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
