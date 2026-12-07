// Картки-картинки: малюємо SVG (це просто текст з тегами, як HTML),
// а бібліотека resvg перетворює його на PNG, який бот надсилає як фото.
//
// Чому resvg-wasm: він працює без нативних модулів (WebAssembly),
// тож запуститься і на Windows, і на будь-якому хостингу.
// Шрифт Montserrat лежить у assets/fonts (ліцензія OFL — можна вільно використовувати).

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { currentTz } from './settings.js';

const require = createRequire(import.meta.url);
const FONTS_DIR = path.join(import.meta.dirname, 'assets', 'fonts');

// ---------- Підготовка (один раз) ----------

let ready = null;
let fontBuffers = [];

function init() {
  ready ??= (async () => {
    await initWasm(fs.readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
    fontBuffers = fs
      .readdirSync(FONTS_DIR)
      .filter((f) => f.endsWith('.ttf'))
      .map((f) => fs.readFileSync(path.join(FONTS_DIR, f)));
  })();
  return ready;
}

async function toPng(svg) {
  await init();
  const resvg = new Resvg(svg, {
    font: { fontBuffers, defaultFontFamily: 'Montserrat', loadSystemFonts: false },
  });
  return Buffer.from(resvg.render().asPng());
}

// ---------- Кольори і дрібні помічники ----------

const C = {
  bgTop: '#0d4a2b',
  bgBottom: '#05200f',
  gold: '#f5c542',
  teal: '#4fd1c5',
  white: '#ffffff',
  muted: '#9fc3ad',
  panel: 'rgba(255,255,255,0.06)',
  red: '#ef4444',
  green: '#22c55e',
  gray: '#94a3b8',
};

const W = 1200;

// Екранування для SVG (те саме, що для HTML)
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Обрізає довгий текст під потрібну ширину (приблизно: літера ≈ 0.62 розміру шрифту)
function fit(text, maxWidth, size) {
  const s = String(text ?? '');
  const maxChars = Math.floor(maxWidth / (size * 0.62));
  return s.length > maxChars ? s.slice(0, maxChars - 1).trimEnd() + '…' : s;
}

function text(x, y, value, { size = 28, weight = 700, color = C.white, anchor = 'middle', maxWidth, spacing = 0 } = {}) {
  const content = maxWidth ? fit(value, maxWidth, size) : value;
  return (
    `<text x="${x}" y="${y}" font-family="Montserrat" font-size="${size}" font-weight="${weight}" ` +
    `fill="${color}" text-anchor="${anchor}" letter-spacing="${spacing}">${esc(content)}</text>`
  );
}

const teamName = (team) => team.shortName || team.name;
// Часовий пояс береться з налаштувань чату (див. settings.js)

function formatDate(iso) {
  return new Date(iso).toLocaleString('uk-UA', {
    timeZone: currentTz(),
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// Фон: темно-зелений градієнт + смуги газону + золота рамка
function background(height) {
  let stripes = '';
  for (let i = 1; i < 12; i += 2) {
    stripes += `<rect x="${(i * W) / 12}" y="0" width="${W / 12}" height="${height}" fill="#fff" opacity="0.035"/>`;
  }
  return (
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${C.bgTop}"/><stop offset="1" stop-color="${C.bgBottom}"/>` +
    `</linearGradient></defs>` +
    `<rect width="${W}" height="${height}" fill="url(#bg)"/>` +
    stripes +
    `<rect x="8" y="8" width="${W - 16}" height="${height - 16}" rx="28" fill="none" stroke="${C.gold}" stroke-opacity="0.55" stroke-width="3"/>`
  );
}

function footer(height) {
  return text(W - 48, height - 34, '@futbol_table_bot', { size: 22, weight: 500, color: C.muted, anchor: 'end' });
}

function svgDoc(height, body) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}">` +
    background(height) +
    body +
    footer(height) +
    `</svg>`
  );
}

// ---------- Емблеми клубів ----------

// Завантажуємо картинку емблеми і вбудовуємо її в SVG як data:URI.
// Емблеми не змінюються, тому кешуємо назавжди (поки бот працює)
const crestCache = new Map();

async function loadCrest(url) {
  if (!url) return null;
  if (crestCache.has(url)) return crestCache.get(url);
  let dataUri = null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const type = url.endsWith('.svg') ? 'image/svg+xml' : response.headers.get('content-type') || 'image/png';
      const bytes = Buffer.from(await response.arrayBuffer());
      dataUri = `data:${type};base64,${bytes.toString('base64')}`;
    }
  } catch {
    // немає емблеми — намалюємо кружечок з абревіатурою
  }
  crestCache.set(url, dataUri);
  return dataUri;
}

function crest(cx, cy, size, dataUri, team) {
  const glow = `<circle cx="${cx}" cy="${cy}" r="${size * 0.62}" fill="#fff" opacity="0.07"/>`;
  if (dataUri) {
    return (
      glow +
      `<image href="${dataUri}" x="${cx - size / 2}" y="${cy - size / 2}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet"/>`
    );
  }
  const tla = (team.tla || teamName(team).slice(0, 3)).toUpperCase();
  return (
    glow +
    `<circle cx="${cx}" cy="${cy}" r="${size / 2}" fill="${C.panel}" stroke="${C.gold}" stroke-width="3"/>` +
    text(cx, cy + size * 0.12, tla, { size: size * 0.3, weight: 800, color: C.gold })
  );
}

// Шапка з двома командами: емблеми по боках, назви під ними
async function teamsHeader(teamA, teamB, top) {
  const [a, b] = await Promise.all([loadCrest(teamA.crest), loadCrest(teamB.crest)]);
  return (
    crest(240, top + 80, 150, a, teamA) +
    crest(960, top + 80, 150, b, teamB) +
    text(240, top + 215, teamName(teamA), { size: 34, maxWidth: 400 }) +
    text(960, top + 215, teamName(teamB), { size: 34, maxWidth: 400 })
  );
}

function badge(x, y, label, color) {
  const width = label.length * 17 + 48;
  return (
    `<rect x="${x - width}" y="${y - 30}" width="${width}" height="42" rx="21" fill="${color}"/>` +
    text(x - width / 2, y - 1, label, { size: 22, weight: 800, color: color === C.gold ? '#1a1a1a' : C.white, spacing: 1 })
  );
}

// ---------- Картка матчу ----------

const minute = (e) => `${e.time.elapsed}${e.time.extra ? '+' + e.time.extra : ''}'`;

// Голи й червоні картки з подій API-Football, розкладені на господарів і гостей
function keyEvents(events, fixture) {
  const homeId = fixture?.teams?.home?.id;
  const result = { home: [], away: [] };
  for (const e of events || []) {
    const isGoal = e.type === 'Goal' && e.detail !== 'Missed Penalty';
    const isRed = e.type === 'Card' && (e.detail === 'Red Card' || e.detail.includes('Second'));
    if (!isGoal && !isRed) continue;
    const note = e.detail === 'Own Goal' ? ' (аг)' : e.detail === 'Penalty' ? ' (пен.)' : '';
    const item = { kind: isGoal ? 'goal' : 'red', label: `${minute(e)} ${e.player?.name || ''}${note}` };
    (e.team?.id === homeId ? result.home : result.away).push(item);
  }
  return result;
}

function eventItem(x, y, item, anchor) {
  // Значок: м'ячик (білий круг) для гола, червоний прямокутник для вилучення
  const iconX = anchor === 'end' ? x - 14 : x + 14;
  const textX = anchor === 'end' ? x - 36 : x + 36;
  const icon =
    item.kind === 'goal'
      ? `<circle cx="${iconX}" cy="${y - 9}" r="9" fill="${C.white}"/><circle cx="${iconX}" cy="${y - 9}" r="3.5" fill="#1a1a1a"/>`
      : `<rect x="${iconX - 7}" y="${y - 20}" width="14" height="20" rx="2" fill="${C.red}"/>`;
  return icon + text(textX, y, item.label, { size: 24, weight: 500, anchor, maxWidth: 440 });
}

const STAT_ROWS = [
  ['Ball Possession', 'Володіння'],
  ['expected_goals', 'xG'],
  ['Total Shots', 'Удари'],
  ['Shots on Goal', 'У ствол'],
  ['Corner Kicks', 'Кутові'],
  ['Fouls', 'Фоли'],
];

function statRows(statistics, top) {
  const value = (side, type) => statistics[side].statistics.find((s) => s.type === type)?.value ?? 0;
  let svg = '';
  let y = top;
  for (const [type, label] of STAT_ROWS) {
    const a = value(0, type);
    const b = value(1, type);
    const na = parseFloat(a) || 0;
    const nb = parseFloat(b) || 0;
    const share = na + nb > 0 ? na / (na + nb) : 0.5;

    svg +=
      text(110, y, String(a), { size: 30, weight: 800, color: na > nb ? C.gold : C.white, anchor: 'start' }) +
      text(W / 2, y, label, { size: 24, weight: 500, color: C.muted }) +
      text(W - 110, y, String(b), { size: 30, weight: 800, color: nb > na ? C.teal : C.white, anchor: 'end' });

    // Шкала: ліва частина — господарі (золота), права — гості (бірюзова)
    const barX = 110;
    const barW = W - 220;
    const split = Math.round(barW * share);
    svg +=
      `<rect x="${barX}" y="${y + 16}" width="${barW}" height="10" rx="5" fill="#fff" opacity="0.08"/>` +
      `<rect x="${barX}" y="${y + 16}" width="${split}" height="10" rx="5" fill="${C.gold}"/>` +
      `<rect x="${barX + split + 4}" y="${y + 16}" width="${Math.max(0, barW - split - 4)}" height="10" rx="5" fill="${C.teal}"/>`;
    y += 74;
  }
  return { svg, bottom: y };
}

/**
 * Картка матчу.
 * match      — матч з football-data
 * events     — події API-Football (необов'язково)
 * fixture    — матч API-Football (щоб знати, хто господарі)
 * statistics — статистика API-Football (необов'язково)
 * headline   — напис у бейджі замість статусу, наприклад "ГОЛ!"
 * note       — рядок під рахунком (наприклад, автор гола)
 */
export async function renderMatchCard({ match, events, fixture, statistics, headline, note }) {
  const home = match.score.fullTime.home;
  const away = match.score.fullTime.away;
  const started = home !== null && home !== undefined;
  const isLive = match.status === 'IN_PLAY' || match.status === 'PAUSED';

  let status;
  if (headline) status = badge(W - 48, 72, headline, C.gold);
  else if (isLive) status = badge(W - 48, 72, '● LIVE', C.red);
  else if (match.status === 'FINISHED') status = badge(W - 48, 72, 'ЗАВЕРШЕНО', 'rgba(255,255,255,0.15)');
  else status = badge(W - 48, 72, formatDate(match.utcDate), 'rgba(255,255,255,0.15)');

  let body =
    text(48, 72, (match.competition?.name || '').toUpperCase(), { size: 24, weight: 800, color: C.gold, anchor: 'start', spacing: 2, maxWidth: 700 }) +
    status +
    (await teamsHeader(match.homeTeam, match.awayTeam, 110));

  // Рахунок по центру
  const score = started ? `${home} : ${away}` : 'VS';
  body += text(W / 2, 235, score, { size: started ? 110 : 80, weight: 800 });
  const sub = started ? formatDate(match.utcDate) : 'Початок';
  body += text(W / 2, 290, sub, { size: 22, weight: 500, color: C.muted });

  let y = 365;
  if (note) {
    body += text(W / 2, y, note, { size: 28, weight: 700, color: C.gold, maxWidth: 1000 });
    y += 50;
  }

  // Голи й вилучення: господарі зліва, гості справа
  const { home: homeEvents, away: awayEvents } = keyEvents(events, fixture);
  const rows = Math.max(homeEvents.length, awayEvents.length);
  if (rows) {
    y += 10;
    homeEvents.forEach((item, i) => (body += eventItem(W / 2 - 40, y + i * 40, item, 'end')));
    awayEvents.forEach((item, i) => (body += eventItem(W / 2 + 40, y + i * 40, item, 'start')));
    body += `<line x1="${W / 2}" y1="${y - 28}" x2="${W / 2}" y2="${y + (rows - 1) * 40 + 8}" stroke="#fff" stroke-opacity="0.15" stroke-width="2"/>`;
    y += rows * 40 + 10;
  }

  // Статистика
  if (statistics && statistics.length >= 2) {
    y += 20;
    body += `<rect x="60" y="${y}" width="${W - 120}" height="${STAT_ROWS.length * 74 + 70}" rx="22" fill="${C.panel}"/>`;
    body += text(W / 2, y + 46, 'СТАТИСТИКА', { size: 22, weight: 800, color: C.gold, spacing: 3 });
    const stats = statRows(statistics, y + 100);
    body += stats.svg;
    y = stats.bottom - 10;
  }

  const height = Math.max(y + 70, 470);
  return toPng(svgDoc(height, body));
}

// ---------- Картка порівняння ----------

const FORM = { W: ['В', C.green], D: ['Н', C.gray], L: ['П', C.red] };

function formRow(x, y, form, anchor) {
  // Від старшого матчу до свіжого — свіжий завжди ближче до центру картки
  return form
    .map((r, i) => {
      const cx = anchor === 'end' ? x - 22 - i * 52 : x + 22 + i * 52;
      const [letter, color] = FORM[r] || ['?', C.gray];
      return `<circle cx="${cx}" cy="${y}" r="21" fill="${color}"/>` + text(cx, y + 8, letter, { size: 22, weight: 800 });
    })
    .join('');
}

export async function renderCompareCard({ teamA, teamB, statsA, statsB, posA, posB, nextMatch, prediction }) {
  let body =
    text(48, 72, 'ПОРІВНЯННЯ КОМАНД', { size: 24, weight: 800, color: C.gold, anchor: 'start', spacing: 2 }) +
    (nextMatch ? badge(W - 48, 72, formatDate(nextMatch.utcDate), 'rgba(255,255,255,0.15)') : '') +
    (await teamsHeader(teamA, teamB, 110)) +
    text(W / 2, 215, 'VS', { size: 64, weight: 800, color: C.gold });

  // Шанси на перемогу: три великі числа + кольорова шкала
  const p = prediction;
  let y = 400;
  body +=
    text(W / 2, y, 'ШАНСИ НА ПЕРЕМОГУ', { size: 22, weight: 800, color: C.muted, spacing: 3 }) +
    text(240, y + 70, `${p.winA}%`, { size: 60, weight: 800, color: C.gold }) +
    text(W / 2, y + 70, `${p.draw}%`, { size: 60, weight: 800, color: C.white }) +
    text(960, y + 70, `${p.winB}%`, { size: 60, weight: 800, color: C.teal }) +
    text(240, y + 105, 'перемога', { size: 20, weight: 500, color: C.muted }) +
    text(W / 2, y + 105, 'нічия', { size: 20, weight: 500, color: C.muted }) +
    text(960, y + 105, 'перемога', { size: 20, weight: 500, color: C.muted });

  const barX = 110;
  const barW = W - 220;
  const wA = Math.round((barW * p.winA) / 100);
  const wD = Math.round((barW * p.draw) / 100);
  const barY = y + 135;
  body +=
    `<clipPath id="bar"><rect x="${barX}" y="${barY}" width="${barW}" height="20" rx="10"/></clipPath>` +
    `<g clip-path="url(#bar)">` +
    `<rect x="${barX}" y="${barY}" width="${wA}" height="20" fill="${C.gold}"/>` +
    `<rect x="${barX + wA}" y="${barY}" width="${wD}" height="20" fill="${C.gray}"/>` +
    `<rect x="${barX + wA + wD}" y="${barY}" width="${barW - wA - wD}" height="20" fill="${C.teal}"/>` +
    `</g>`;

  y = barY + 70;
  body += text(
    W / 2,
    y,
    `Очікувані голи ${p.goalsA.toFixed(1)} — ${p.goalsB.toFixed(1)}   ·   Найімовірніше ${p.likelyScore}`,
    { size: 26, weight: 700 }
  );

  // Таблиця показників: краще значення підсвічуємо
  y += 40;
  const rows = [
    ['Місце в лізі', posA?.position ?? '—', posB?.position ?? '—', 'low'],
    ['Очок за гру', statsA.pointsPerGame.toFixed(2), statsB.pointsPerGame.toFixed(2), 'high'],
    ['Забиває за гру', statsA.scoredPerGame.toFixed(2), statsB.scoredPerGame.toFixed(2), 'high'],
    ['Пропускає за гру', statsA.concededPerGame.toFixed(2), statsB.concededPerGame.toFixed(2), 'low'],
    ['Перемоги-нічиї-поразки', `${statsA.wins}-${statsA.draws}-${statsA.losses}`, `${statsB.wins}-${statsB.draws}-${statsB.losses}`, null],
  ];
  const panelH = rows.length * 62 + 130;
  body += `<rect x="60" y="${y}" width="${W - 120}" height="${panelH}" rx="22" fill="${C.panel}"/>`;
  let ry = y + 60;
  for (const [label, a, b, better] of rows) {
    const na = parseFloat(a);
    const nb = parseFloat(b);
    let colorA = C.white;
    let colorB = C.white;
    if (better && Number.isFinite(na) && Number.isFinite(nb) && na !== nb) {
      const aWins = better === 'high' ? na > nb : na < nb;
      if (aWins) colorA = C.gold;
      else colorB = C.teal;
    }
    body +=
      text(130, ry, String(a), { size: 30, weight: 800, color: colorA, anchor: 'start' }) +
      text(W / 2, ry, label, { size: 24, weight: 500, color: C.muted }) +
      text(W - 130, ry, String(b), { size: 30, weight: 800, color: colorB, anchor: 'end' });
    ry += 62;
  }
  // Форма: останні 5 матчів
  body +=
    formRow(110, ry - 8, statsA.form, 'start') +
    text(W / 2, ry, 'Форма', { size: 24, weight: 500, color: C.muted }) +
    formRow(W - 110, ry - 8, statsB.form, 'end');

  const height = y + panelH + 80;
  return toPng(svgDoc(height, body));
}

// ---------- Турнірна таблиця ----------

// Кольорові зони: хто їде в єврокубки, хто вилітає
const ZONE_COLORS = { cl: '#22c55e', euro: '#3b82f6', playoff: '#eab308', relegationPlayoff: '#f97316', out: C.red };

function zoneOf(code, position, total) {
  if (['CL', 'EL', 'ECL'].includes(code)) return position <= 8 ? 'cl' : position <= 24 ? 'playoff' : 'out';
  if (code === 'UPL') {
    if (position === 1) return 'cl';
    if (position <= 3) return 'euro';
    if (position > total - 2) return 'out';
    if (position > total - 4) return 'relegationPlayoff';
    return null;
  }
  if (position <= 4) return 'cl';
  if (position > total - 3) return 'out';
  return null;
}

const LEGENDS = {
  CL: [['cl', '1/8 фіналу'], ['playoff', 'плей-оф'], ['out', 'виліт']],
  EL: [['cl', '1/8 фіналу'], ['playoff', 'плей-оф'], ['out', 'виліт']],
  ECL: [['cl', '1/8 фіналу'], ['playoff', 'плей-оф'], ['out', 'виліт']],
  UPL: [['cl', 'Ліга чемпіонів'], ['euro', 'єврокубки'], ['relegationPlayoff', 'перехідні'], ['out', 'виліт']],
  default: [['cl', 'Ліга чемпіонів'], ['out', 'зона вильоту']],
};

export async function renderStandingsCard({ leagueName, code, table }) {
  const ROW = 54;
  const TOP = 190;
  const crests = await Promise.all(table.map((r) => loadCrest(r.team.crest)));

  // Назва ліги без емодзі-прапора (у шрифті немає емодзі)
  const cleanName = leagueName.replace(/^[^\p{L}]+/u, '');
  const today = new Date().toLocaleDateString('uk-UA', { timeZone: currentTz(), day: '2-digit', month: '2-digit', year: 'numeric' });

  let body =
    text(48, 78, cleanName.toUpperCase(), { size: 34, weight: 800, color: C.gold, anchor: 'start', spacing: 1, maxWidth: 820 }) +
    text(W - 48, 78, `станом на ${today}`, { size: 22, weight: 500, color: C.muted, anchor: 'end' });

  // Колонки: x — центр колонки
  const COLS = [
    ['І', 690, (r) => r.playedGames],
    ['В', 755, (r) => r.won],
    ['Н', 815, (r) => r.draw],
    ['П', 875, (r) => r.lost],
    ['М', 975, (r) => `${r.goalsFor}:${r.goalsAgainst}`],
    ['+/-', 1065, (r) => (r.goalDifference > 0 ? '+' : '') + r.goalDifference],
  ];
  const head = TOP - 26;
  body += text(92, head, '#', { size: 20, weight: 700, color: C.muted });
  body += text(190, head, 'КОМАНДА', { size: 20, weight: 700, color: C.muted, anchor: 'start', spacing: 2 });
  for (const [label, x] of COLS) body += text(x, head, label, { size: 20, weight: 700, color: C.muted });
  body += text(1135, head, 'О', { size: 20, weight: 800, color: C.gold });

  table.forEach((r, i) => {
    const y = TOP + i * ROW; // верх рядка
    const mid = y + ROW / 2;
    const zone = zoneOf(code, r.position, table.length);

    if (i % 2 === 0) body += `<rect x="40" y="${y}" width="${W - 80}" height="${ROW}" rx="12" fill="#fff" opacity="0.045"/>`;
    if (zone) body += `<rect x="40" y="${y + 8}" width="7" height="${ROW - 16}" rx="3.5" fill="${ZONE_COLORS[zone]}"/>`;

    body += text(92, mid + 9, r.position, { size: 24, weight: 800, color: zone ? ZONE_COLORS[zone] : C.white });
    body += crests[i]
      ? `<image href="${crests[i]}" x="${150 - 19}" y="${mid - 19}" width="38" height="38" preserveAspectRatio="xMidYMid meet"/>`
      : `<circle cx="150" cy="${mid}" r="17" fill="${C.panel}" stroke="${C.gold}" stroke-width="2"/>`;
    body += text(190, mid + 9, teamName(r.team), { size: 25, weight: 700, anchor: 'start', maxWidth: 440 });
    for (const [, x, value] of COLS) {
      body += text(x, mid + 8, value(r), { size: 22, weight: 500, color: '#dbe8df' });
    }
    body += text(1135, mid + 9, r.points, { size: 26, weight: 800, color: C.gold });
  });

  // Легенда зон
  let y = TOP + table.length * ROW + 50;
  let x = 48;
  for (const [zone, label] of LEGENDS[code] || LEGENDS.default) {
    body += `<rect x="${x}" y="${y - 18}" width="22" height="22" rx="6" fill="${ZONE_COLORS[zone]}"/>`;
    body += text(x + 34, y, label, { size: 22, weight: 500, color: C.muted, anchor: 'start' });
    x += 34 + label.length * 13 + 40;
  }

  return toPng(svgDoc(y + 60, body));
}

// ---------- 🏆 Меню ліг ----------
// Сітка 3×3: логотип ліги на білому кружечку, назва і країна.
// Порядок плиток збігається з кнопками під картинкою.

const FD_LOGO = (code) => `https://crests.football-data.org/${code}.png`;
const SDB_LOGO = (file) => `https://r2.thesportsdb.com/images/media/league/badge/${file}.png`;

export const MENU_LEAGUES = [
  { code: 'PL', title: "Прем'єр-ліга", sub: 'Англія', logo: FD_LOGO('PL') },
  { code: 'PD', title: 'Ла Ліга', sub: 'Іспанія', logo: FD_LOGO('PD') },
  { code: 'BL1', title: 'Бундесліга', sub: 'Німеччина', logo: FD_LOGO('BL1') },
  { code: 'SA', title: 'Серія A', sub: 'Італія', logo: FD_LOGO('SA') },
  { code: 'FL1', title: 'Ліга 1', sub: 'Франція', logo: FD_LOGO('FL1') },
  { code: 'UPL', title: 'УПЛ', sub: 'Україна', logo: SDB_LOGO('qprvpy1471773025') },
  { code: 'CL', title: 'Ліга чемпіонів', sub: 'УЄФА', logo: FD_LOGO('CL'), cup: true },
  { code: 'EL', title: 'Ліга Європи', sub: 'УЄФА', logo: FD_LOGO('EL'), cup: true },
  { code: 'ECL', title: 'Ліга конференцій', sub: 'УЄФА', logo: SDB_LOGO('ymfo5j1718775759'), cup: true, dark: true },
];

let menuPng = null; // меню однакове для всіх — малюємо один раз

export async function renderLeaguesMenu() {
  if (menuPng) return menuPng;
  const logos = await Promise.all(MENU_LEAGUES.map((l) => loadCrest(l.logo)));

  const TOP = 170;
  const GAP = 24;
  const TILE_W = (W - 2 * 48 - 2 * GAP) / 3;
  const TILE_H = 250;

  let body =
    text(W / 2, 92, 'ОБЕРИ ЛІГУ', { size: 50, weight: 800, color: C.gold, spacing: 4 }) +
    text(W / 2, 134, 'таблиці · бомбардири · розклад · результати', { size: 24, weight: 500, color: C.muted });

  MENU_LEAGUES.forEach((league, i) => {
    const x = 48 + (i % 3) * (TILE_W + GAP);
    const y = TOP + Math.floor(i / 3) * (TILE_H + GAP);
    const cx = x + TILE_W / 2;
    const accent = league.cup ? C.teal : C.gold;

    body += `<rect x="${x}" y="${y}" width="${TILE_W}" height="${TILE_H}" rx="22" fill="#fff" opacity="0.06"/>`;
    body += `<rect x="${x}" y="${y}" width="${TILE_W}" height="${TILE_H}" rx="22" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="2"/>`;
    body += `<circle cx="${cx}" cy="${y + 88}" r="62" fill="${league.dark ? '#0b1f3a' : '#fff'}"/>`; // білий логотип — на темному кружечку
    body += logos[i]
      ? `<image href="${logos[i]}" x="${cx - 42}" y="${y + 46}" width="84" height="84" preserveAspectRatio="xMidYMid meet"/>`
      : text(cx, y + 100, league.code, { size: 30, weight: 800, color: C.bgTop });
    body += text(cx, y + 194, league.title, { size: 28, weight: 800, maxWidth: TILE_W - 24 });
    body += text(cx, y + 228, league.sub.toUpperCase(), { size: 18, weight: 600, color: accent, spacing: 3 });
  });

  const height = TOP + 3 * TILE_H + 2 * GAP + 80;
  const png = await toPng(svgDoc(height, body));
  if (logos.every(Boolean)) menuPng = png; // якщо якийсь логотип не завантажився — спробуємо наступного разу
  return png;
}

// ---------- 🛡 Картка команди ----------
// Емблема і назва, форма (В/Н/П), останні результати й найближчі матчі

function shortDate(iso, withTime) {
  return new Date(iso).toLocaleString('uk-UA', {
    timeZone: currentTz(),
    day: '2-digit',
    month: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

function sectionTitle(y, label) {
  return (
    text(48, y, label, { size: 22, weight: 800, color: C.gold, anchor: 'start', spacing: 3 }) +
    `<rect x="48" y="${y + 14}" width="${W - 96}" height="2" fill="${C.gold}" opacity="0.25"/>`
  );
}

// Рядок матчу: господарі праворуч від центру ← [рахунок або час] → гості
function matchRow(y, m, crests, { left, center, centerColor, centerText, note }) {
  const mid = y + 32;
  let row = `<rect x="40" y="${y}" width="${W - 80}" height="64" rx="14" fill="#fff" opacity="0.045"/>`;
  row += text(64, mid + 8, left, { size: 20, weight: 600, color: C.muted, anchor: 'start' });
  row += text(W / 2 - 128, mid + 9, teamName(m.homeTeam), { size: 26, weight: 700, anchor: 'end', maxWidth: 320 });
  row += crests[0] ? `<image href="${crests[0]}" x="${W / 2 - 104}" y="${mid - 19}" width="38" height="38" preserveAspectRatio="xMidYMid meet"/>` : '';
  row += `<rect x="${W / 2 - 52}" y="${mid - 22}" width="104" height="44" rx="12" fill="${center}"/>`;
  row += text(W / 2, mid + 9, centerText, { size: 24, weight: 800, color: centerColor });
  row += crests[1] ? `<image href="${crests[1]}" x="${W / 2 + 66}" y="${mid - 19}" width="38" height="38" preserveAspectRatio="xMidYMid meet"/>` : '';
  row += text(W / 2 + 128, mid + 9, teamName(m.awayTeam), { size: 26, weight: 700, anchor: 'start', maxWidth: note ? 250 : 380 });
  if (note) row += text(W - 64, mid + 7, note, { size: 16, weight: 600, color: C.muted, anchor: 'end', maxWidth: 170 });
  return row;
}

const RESULT_STYLE = { W: [C.green, C.white], D: ['#64748b', C.white], L: [C.red, C.white] };

export async function renderTeamCard(team, { results, upcoming }) {
  const shownResults = results.slice(0, 5);
  const shownUpcoming = upcoming.slice(0, 5);
  const all = [...shownResults, ...shownUpcoming];
  const [own, ...pairs] = await Promise.all([
    loadCrest(team.crest),
    ...all.map((m) => Promise.all([loadCrest(m.homeTeam.crest), loadCrest(m.awayTeam.crest)])),
  ]);

  // Результат з погляду нашої команди
  const outcome = (m) => {
    const { home, away } = m.score.fullTime;
    const isHome = m.homeTeam.id === team.id;
    const diff = isHome ? home - away : away - home;
    return diff > 0 ? 'W' : diff < 0 ? 'L' : 'D';
  };

  // Шапка: емблема, назва, стадіон; праворуч — форма (від старшого до свіжого)
  let body = crest(140, 140, 150, own, team);
  body += text(250, 128, team.name, { size: 46, weight: 800, anchor: 'start', maxWidth: 560 });
  if (team.venue) body += text(250, 174, team.venue, { size: 22, weight: 500, color: C.muted, anchor: 'start', maxWidth: 560 });
  if (shownResults.length) {
    const form = shownResults.map(outcome).reverse();
    body += text(W - 60, 100, 'ФОРМА', { size: 18, weight: 800, color: C.gold, anchor: 'end', spacing: 3 });
    body += formRow(W - 60, 140, [...form].reverse(), 'end');
  }

  let y = 270;
  body += sectionTitle(y, 'ОСТАННІ МАТЧІ');
  y += 36;
  if (!shownResults.length) {
    body += text(W / 2, y + 40, 'Немає даних', { size: 24, weight: 500, color: C.muted });
    y += 64;
  }
  shownResults.forEach((m, i) => {
    const [bg, fg] = RESULT_STYLE[outcome(m)];
    body += matchRow(y, m, pairs[i], {
      left: shortDate(m.utcDate),
      center: bg,
      centerColor: fg,
      centerText: `${m.score.fullTime.home} : ${m.score.fullTime.away}`,
    });
    y += 74;
  });

  y += 30;
  body += sectionTitle(y, 'НАЙБЛИЖЧІ МАТЧІ');
  y += 36;
  if (!shownUpcoming.length) {
    body += text(W / 2, y + 40, 'Поки не заплановано', { size: 24, weight: 500, color: C.muted });
    y += 64;
  }
  shownUpcoming.forEach((m, i) => {
    const live = m.status === 'IN_PLAY' || m.status === 'PAUSED';
    const [date, time] = shortDate(m.utcDate, true).split(', ');
    body += matchRow(y, m, pairs[shownResults.length + i], {
      left: live ? 'LIVE' : date,
      center: live ? C.red : 'rgba(255,255,255,0.1)',
      centerColor: live ? C.white : C.gold,
      centerText: live ? `${m.score.fullTime.home ?? 0} : ${m.score.fullTime.away ?? 0}` : time,
      note: m.competition?.name,
    });
    y += 74;
  });

  return toPng(svgDoc(y + 70, body));
}

// ---------- 👋 Банер привітання ----------
// Однаковий для всіх (ім'я пишемо в підписі), тому малюємо один раз

const FEATURES = [
  ['table', 'Таблиці', 'бомбардири · розклад'],
  ['live', 'Live', 'рахунки і деталі матчів'],
  ['squad', 'Склади', 'команда і склад на матч'],
  ['vs', 'Порівняння', 'шанси на перемогу'],
  ['star', 'Сповіщення', 'голи улюблених команд'],
  ['target', 'Прогнози', 'гра «Вгадай рахунок»'],
];

// Прості іконки з фігур (у шрифті немає емодзі)
function featureIcon(kind, cx, cy) {
  const g = C.gold;
  switch (kind) {
    case 'table':
      return [0, 1, 2].map((i) => `<rect x="${cx - 26}" y="${cy - 20 + i * 16}" width="${52 - i * 12}" height="9" rx="4.5" fill="${g}"/>`).join('');
    case 'live':
      return `<circle cx="${cx}" cy="${cy}" r="24" fill="none" stroke="${C.red}" stroke-width="4" opacity="0.5"/><circle cx="${cx}" cy="${cy}" r="14" fill="${C.red}"/>`;
    case 'squad':
      return [-22, 0, 22].map((dx, i) => `<circle cx="${cx + dx}" cy="${cy - 8 + (i === 1 ? -6 : 0)}" r="9" fill="${g}"/><rect x="${cx + dx - 11}" y="${cy + 4 + (i === 1 ? -6 : 0)}" width="22" height="18" rx="8" fill="${g}"/>`).join('');
    case 'vs':
      return text(cx, cy + 11, 'VS', { size: 32, weight: 800, color: g });
    case 'star': {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const r = i % 2 ? 12 : 28;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
      });
      return `<polygon points="${pts.join(' ')}" fill="${g}"/>`;
    }
    case 'target':
      return `<circle cx="${cx}" cy="${cy}" r="26" fill="none" stroke="${g}" stroke-width="5"/><circle cx="${cx}" cy="${cy}" r="14" fill="none" stroke="${g}" stroke-width="5"/><circle cx="${cx}" cy="${cy}" r="5" fill="${g}"/>`;
    default:
      return '';
  }
}

let welcomePng = null;

export async function renderWelcomeCard() {
  if (welcomePng) return welcomePng;
  const TOP = 190;
  const GAP = 24;
  const TILE_W = (W - 96 - 2 * GAP) / 3;
  const TILE_H = 200;

  let body =
    text(W / 2, 96, 'ФУТБОЛЬНИЙ ПОМІЧНИК', { size: 50, weight: 800, color: C.gold, spacing: 4 }) +
    text(W / 2, 140, 'топ-ліги Європи, єврокубки та УПЛ', { size: 24, weight: 500, color: C.muted });

  FEATURES.forEach(([icon, title, sub], i) => {
    const x = 48 + (i % 3) * (TILE_W + GAP);
    const y = TOP + Math.floor(i / 3) * (TILE_H + GAP);
    const cx = x + TILE_W / 2;
    body += `<rect x="${x}" y="${y}" width="${TILE_W}" height="${TILE_H}" rx="22" fill="#fff" opacity="0.06"/>`;
    body += `<rect x="${x}" y="${y}" width="${TILE_W}" height="${TILE_H}" rx="22" fill="none" stroke="${C.gold}" stroke-opacity="0.35" stroke-width="2"/>`;
    body += `<circle cx="${cx}" cy="${y + 64}" r="42" fill="#fff" opacity="0.08"/>`;
    body += featureIcon(icon, cx, y + 64);
    body += text(cx, y + 144, title, { size: 30, weight: 800 });
    body += text(cx, y + 178, sub, { size: 19, weight: 500, color: C.muted, maxWidth: TILE_W - 24 });
  });

  const y = TOP + 2 * TILE_H + GAP + 40;
  body += `<rect x="48" y="${y}" width="${W - 96}" height="84" rx="22" fill="${C.gold}" opacity="0.12"/>`;
  body += text(W / 2, y + 53, 'Просто напиши назву клубу — або дві через дефіс', { size: 26, weight: 700, color: C.gold });

  welcomePng = await toPng(svgDoc(y + 84 + 80, body));
  return welcomePng;
}
