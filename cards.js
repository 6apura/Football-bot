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
import jpeg from 'jpeg-js';
import { currentTz, cityOf } from './settings.js';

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

// Готова картка PNG → JPEG. Inline-режим Telegram приймає за посиланням лише JPEG.
// PNG «перемальовуємо» тим самим resvg (картинка всередині SVG) і стискаємо чистим JS
export async function toJpeg(png, quality = 85) {
  await init();
  const width = png.readUInt32BE(16); // розміри — у заголовку PNG (IHDR)
  const height = png.readUInt32BE(20);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">` +
    `<rect width="100%" height="100%" fill="${C.bgBottom}"/>` +
    `<image width="${width}" height="${height}" xlink:href="data:image/png;base64,${png.toString('base64')}"/></svg>`;
  const image = new Resvg(svg).render();
  return Buffer.from(jpeg.encode({ data: image.pixels, width: image.width, height: image.height }, quality).data);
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

// Підпис унизу кожної картки: канал ліворуч, бот праворуч — картку видно, хоч би куди її переслали
export const CHANNEL_HANDLE = 'third_half_ua';
function footer(height) {
  return (
    text(48, height - 34, `@${CHANNEL_HANDLE}`, { size: 22, weight: 700, color: C.gold, anchor: 'start' }) +
    text(W - 48, height - 34, '@futbol_table_bot', { size: 22, weight: 500, color: C.muted, anchor: 'end' })
  );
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
export async function renderMatchCard({ match, events, fixture, statistics, headline, headlineColor, note }) {
  const home = match.score.fullTime.home;
  const away = match.score.fullTime.away;
  const started = home !== null && home !== undefined;
  const isLive = match.status === 'IN_PLAY' || match.status === 'PAUSED';

  let status;
  if (headline) status = badge(W - 48, 72, headline, headlineColor || C.gold);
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

// Коротка назва ліги під назвою команди: «1 місце · Ла Ліга»
const LEAGUE_SHORT = { PL: 'АПЛ', PD: 'Ла Ліга', BL1: 'Бундесліга', SA: 'Серія A', FL1: 'Ліга 1', CL: 'Ліга чемпіонів' };
const placeLabel = (pos) => (pos ? `${pos.position} місце · ${LEAGUE_SHORT[pos.league] || pos.league}` : '');

export async function renderCompareCard({ teamA, teamB, statsA, statsB, posA, posB, nextMatch, headToHead = [], prediction }) {
  let body =
    text(48, 72, 'ПОРІВНЯННЯ КОМАНД', { size: 24, weight: 800, color: C.gold, anchor: 'start', spacing: 2 }) +
    (nextMatch ? badge(W - 48, 72, formatDate(nextMatch.utcDate), 'rgba(255,255,255,0.15)') : '') +
    (await teamsHeader(teamA, teamB, 110)) +
    text(W / 2, 215, 'VS', { size: 64, weight: 800, color: C.gold }) +
    text(240, 356, placeLabel(posA), { size: 20, weight: 600, color: C.muted }) +
    text(960, 356, placeLabel(posB), { size: 20, weight: 600, color: C.muted });
  // Де грають: вдома в когось або нейтральне поле
  const venue = nextMatch ? `${teamName(nextMatch.homeTeam)} вдома` : 'нейтральне поле';
  body += text(W / 2, 265, venue, { size: 20, weight: 600, color: C.muted, maxWidth: 360 });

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

  y += panelH + 40;

  // Особисті зустрічі: хто переміг — зеленим для команди A, бірюзовим для B
  if (headToHead.length) {
    body += sectionTitle(y + 20, 'ОСОБИСТІ ЗУСТРІЧІ');
    y += 56;
    const crests = await Promise.all(
      headToHead.map((m) => Promise.all([loadCrest(m.homeTeam.crest), loadCrest(m.awayTeam.crest)]))
    );
    headToHead.forEach((m, i) => {
      const home = m.score.fullTime.home ?? 0;
      const away = m.score.fullTime.away ?? 0;
      const winnerId = home > away ? m.homeTeam.id : away > home ? m.awayTeam.id : null;
      const center = winnerId === teamA.id ? '#a8841f' : winnerId === teamB.id ? '#2a8f86' : '#475569';
      body += matchRow(y, m, crests[i], {
        left: new Date(m.utcDate).toLocaleDateString('uk-UA', { timeZone: currentTz(), day: '2-digit', month: '2-digit', year: '2-digit' }),
        center,
        centerColor: C.white,
        centerText: `${home}:${away}`,
      });
      y += 74;
    });
    y += 10;
  }

  // Чесне пояснення моделі
  body +=
    text(W / 2, y + 30, 'Оцінка за моделлю Пуассона: атака й захист в останніх матчах + перевага свого поля.', {
      size: 18, weight: 500, color: C.muted, maxWidth: W - 120,
    }) +
    text(W / 2, y + 58, 'Не враховує травми й мотивацію. Не порада для ставок.', { size: 18, weight: 500, color: C.muted });

  const height = y + 130;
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
function matchRow(y, m, crests, { left = '', leftColor = C.muted, center, centerColor, centerText, note }) {
  const mid = y + 32;
  let row = `<rect x="40" y="${y}" width="${W - 80}" height="64" rx="14" fill="#fff" opacity="0.045"/>`;
  row += text(64, mid + 8, left, { size: 20, weight: 700, color: leftColor, anchor: 'start' });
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

// =====================================================================
// Решта екранів картинками: бомбардири, розклад, результати, Live,
// склад команди, склад на матч (поле), мої команди, таблиця прогнозистів
// =====================================================================

// Шапка списку: назва золотом ліворуч, підзаголовок праворуч
function listHeader(title, subtitle) {
  return (
    text(48, 78, title.toUpperCase(), { size: 34, weight: 800, color: C.gold, anchor: 'start', spacing: 1, maxWidth: 700 }) +
    (subtitle ? text(W - 48, 78, subtitle, { size: 22, weight: 500, color: C.muted, anchor: 'end', maxWidth: 420 }) : '')
  );
}

const cleanLeague = (name) => String(name).replace(/^[^\p{L}]+/u, ''); // без емодзі-прапора

function dayLabel(iso) {
  const s = new Date(iso).toLocaleDateString('uk-UA', { timeZone: currentTz(), weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function groupBy(items, key) {
  const map = new Map();
  for (const item of items) {
    const k = key(item);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(item);
  }
  return map;
}

const crestPairs = (matches) =>
  Promise.all(matches.map((m) => Promise.all([loadCrest(m.homeTeam.crest), loadCrest(m.awayTeam.crest)])));

const timeOf = (iso) => new Date(iso).toLocaleTimeString('uk-UA', { timeZone: currentTz(), hour: '2-digit', minute: '2-digit' });

const MAX_ROWS = 40; // щоб картинка не була безкінечною

// Порожній стан: одна велика підказка посередині
function emptyCard(title, subtitle, message) {
  const body = listHeader(title, subtitle) + text(W / 2, 200, message, { size: 30, weight: 600, color: C.muted, maxWidth: W - 120 });
  return toPng(svgDoc(300, body));
}

// ---------- 📅 Розклад і 🏁 результати ліги ----------

export async function renderFixturesCard({ leagueName, matches, mode }) {
  const isResults = mode === 'results';
  const title = cleanLeague(leagueName);
  const subtitle = isResults ? 'результати за тиждень' : `найближчі матчі · ${cityOfTz()}`;
  if (!matches.length) return emptyCard(title, subtitle, isResults ? 'За останній тиждень матчів не було' : 'На найближчий тиждень матчів немає');

  const shown = matches.slice(0, MAX_ROWS);
  const crests = await crestPairs(shown);
  let body = listHeader(title, subtitle);
  let y = 150;
  let i = 0;
  for (const [day, list] of groupBy(shown, (m) => dayLabel(m.utcDate))) {
    body += sectionTitle(y, day.toUpperCase());
    y += 36;
    for (const m of list) {
      const live = m.status === 'IN_PLAY' || m.status === 'PAUSED';
      const score = `${m.score.fullTime.home ?? 0} : ${m.score.fullTime.away ?? 0}`;
      body += matchRow(y, m, crests[i++], {
        left: live ? 'LIVE' : '',
        leftColor: C.red,
        center: live ? C.red : isResults ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.1)',
        centerColor: live || isResults ? C.white : C.gold,
        centerText: live || isResults ? score : timeOf(m.utcDate),
      });
      y += 74;
    }
    y += 24;
  }
  if (matches.length > shown.length) {
    body += text(W / 2, y + 10, `і ще ${matches.length - shown.length} матчів…`, { size: 22, weight: 600, color: C.muted });
    y += 40;
  }
  return toPng(svgDoc(y + 50, body));
}

const cityOfTz = () => `час: ${cityOf(currentTz())}`;

// ---------- 🔴 Live ----------

export async function renderLiveCard({ matches, realtime }) {
  const updated = `оновлено о ${timeOf(new Date().toISOString())}`;
  if (!matches.length) return emptyCard('Live', updated, 'Зараз жоден матч не йде — загляни пізніше');

  const shown = matches.slice(0, MAX_ROWS);
  const crests = await crestPairs(shown);
  let body =
    `<circle cx="62" cy="67" r="13" fill="${C.red}"/>` +
    text(88, 78, 'LIVE', { size: 34, weight: 800, color: C.white, anchor: 'start', spacing: 2 }) +
    text(W - 48, 78, updated, { size: 22, weight: 500, color: C.muted, anchor: 'end' });
  let y = 150;
  let i = 0;
  for (const [name, list] of groupBy(shown, (m) => m.competition.name)) {
    body += sectionTitle(y, name.toUpperCase());
    y += 36;
    for (const m of list) {
      body += matchRow(y, m, crests[i++], {
        left: m.status === 'PAUSED' ? 'перерва' : m.minute || '',
        leftColor: C.red,
        center: C.red,
        centerColor: C.white,
        centerText: `${m.score.fullTime.home ?? 0} : ${m.score.fullTime.away ?? 0}`,
      });
      y += 74;
    }
    y += 24;
  }
  if (!realtime) {
    body += text(W / 2, y + 6, 'Рахунок може запізнюватися на кілька хвилин', { size: 20, weight: 500, color: C.muted });
    y += 36;
  }
  return toPng(svgDoc(y + 50, body));
}

// ---------- 👟 Бомбардири ----------

const PODIUM = ['#f5c542', '#cbd5e1', '#d97706'];

export async function renderScorersCard({ leagueName, scorers }) {
  const title = cleanLeague(leagueName);
  if (!scorers.length) return emptyCard(title, 'бомбардири', 'Даних про бомбардирів поки немає');

  const list = scorers.slice(0, 20);
  const crests = await Promise.all(list.map((s) => loadCrest(s.team.crest)));
  const ROW = 66;
  let body = listHeader(title, 'найкращі бомбардири');
  const head = 150;
  body += text(W - 230, head, 'ГОЛИ', { size: 18, weight: 800, color: C.gold, spacing: 2 });
  body += text(W - 100, head, 'ПАСИ', { size: 18, weight: 800, color: C.muted, spacing: 2 });

  list.forEach((s, i) => {
    const y = head + 20 + i * ROW;
    const mid = y + ROW / 2;
    if (i % 2 === 0) body += `<rect x="40" y="${y}" width="${W - 80}" height="${ROW}" rx="14" fill="#fff" opacity="0.045"/>`;
    body += i < 3
      ? `<circle cx="88" cy="${mid}" r="20" fill="${PODIUM[i]}"/>` + text(88, mid + 8, i + 1, { size: 22, weight: 800, color: '#1a1a1a' })
      : text(88, mid + 8, i + 1, { size: 24, weight: 800, color: C.muted });
    body += crests[i]
      ? `<image href="${crests[i]}" x="128" y="${mid - 20}" width="40" height="40" preserveAspectRatio="xMidYMid meet"/>`
      : '';
    body += text(188, mid - 2, s.player.name, { size: 26, weight: 700, anchor: 'start', maxWidth: 640 });
    body += text(188, mid + 24, teamName(s.team), { size: 18, weight: 500, color: C.muted, anchor: 'start', maxWidth: 640 });
    body += text(W - 230, mid + 11, s.goals, { size: 34, weight: 800, color: C.gold });
    body += text(W - 100, mid + 9, s.assists ?? '—', { size: 26, weight: 700, color: C.muted });
  });
  return toPng(svgDoc(head + 20 + list.length * ROW + 80, body));
}

// ---------- 👥 Склад команди ----------

const SQUAD_GROUPS = [
  ['Goalkeeper', 'ВОРОТАРІ'],
  ['Defence', 'ЗАХИСНИКИ'],
  ['Midfield', 'ПІВЗАХИСНИКИ'],
  ['Offence', 'НАПАДНИКИ'],
];

function ageOf(p) {
  if (p.age) return p.age;
  if (!p.dateOfBirth) return null;
  const born = new Date(p.dateOfBirth);
  const now = new Date();
  let years = now.getFullYear() - born.getFullYear();
  if (now.getMonth() < born.getMonth() || (now.getMonth() === born.getMonth() && now.getDate() < born.getDate())) years--;
  return years;
}

export async function renderSquadCard(team) {
  const squad = team.squad || [];
  const own = await loadCrest(team.crest);
  let body = crest(118, 112, 120, own, team);
  body += text(210, 104, team.name, { size: 42, weight: 800, anchor: 'start', maxWidth: 900 });
  const ages = squad.map(ageOf).filter(Boolean);
  const info = [`${squad.length} гравців`, ages.length ? `середній вік ${(ages.reduce((a, b) => a + b, 0) / ages.length).toFixed(1)}` : '', team.coach?.name ? `тренер: ${team.coach.name}` : '']
    .filter(Boolean)
    .join(' · ');
  body += text(210, 146, info, { size: 22, weight: 500, color: C.muted, anchor: 'start', maxWidth: 940 });

  if (!squad.length) {
    body += text(W / 2, 260, 'Даних про склад поки немає', { size: 28, weight: 600, color: C.muted });
    return toPng(svgDoc(340, body));
  }

  const known = SQUAD_GROUPS.map(([k]) => k);
  const groups = [...SQUAD_GROUPS, [null, 'ІНШІ']];
  const COLS = 3;
  const COL_W = (W - 96) / COLS;
  const ROW = 70;
  let y = 220;
  for (const [key, label] of groups) {
    const players = squad.filter((p) => (key ? p.position === key : !known.includes(p.position)));
    if (!players.length) continue;
    players.sort((a, b) => (a.number ?? 99) - (b.number ?? 99) || a.name.localeCompare(b.name));
    body += sectionTitle(y, `${label} · ${players.length}`);
    y += 30;
    players.forEach((p, i) => {
      const x = 48 + (i % COLS) * COL_W;
      const top = y + Math.floor(i / COLS) * ROW;
      const mid = top + ROW / 2;
      body += `<rect x="${x}" y="${top + 6}" width="${COL_W - 14}" height="${ROW - 12}" rx="14" fill="#fff" opacity="0.05"/>`;
      const hasNumber = p.number != null;
      const nx = hasNumber ? x + 68 : x + 22;
      if (hasNumber) {
        body += `<circle cx="${x + 34}" cy="${mid}" r="21" fill="${C.gold}"/>`;
        body += text(x + 34, mid + 8, p.number, { size: 20, weight: 800, color: '#1a1a1a' });
      }
      body += text(nx, mid - 1, p.name, { size: 21, weight: 700, anchor: 'start', maxWidth: COL_W - (nx - x) - 28 });
      const years = ageOf(p);
      if (years) body += text(nx, mid + 22, `${years} р.`, { size: 16, weight: 500, color: C.muted, anchor: 'start' });
    });
    y += Math.ceil(players.length / COLS) * ROW + 40;
  }
  return toPng(svgDoc(y + 50, body));
}

// ---------- 📋 Склад на матч: футбольне поле ----------
// Господарі — у нижній половині поля, гості — у верхній.
// Позиції беремо з grid API-Football ("лінія:місце"), кольори — з форми команди

const POS_ROW = { G: 1, D: 2, M: 3, F: 4 };

function placePlayers(lineup) {
  const players = lineup.startXI.map((x) => x.player);
  const hasGrid = players.every((p) => p.grid);
  const rowOf = (p) => (hasGrid ? Number(p.grid.split(':')[0]) : POS_ROW[p.pos] || 3);
  const colOf = (p, i) => (hasGrid ? Number(p.grid.split(':')[1]) : i);
  const rows = new Map();
  players.forEach((p, i) => {
    const r = rowOf(p);
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r).push({ p, c: colOf(p, i) });
  });
  for (const list of rows.values()) list.sort((a, b) => a.c - b.c);
  return rows;
}

const surname = (name) => {
  const parts = String(name || '').split(' ');
  if (parts.length > 1 && /^(junior|jr.?|neto|filho)$/i.test(parts.at(-1))) return parts.slice(-2).join(' ');
  return parts.length > 1 && parts[0].length <= 3 ? parts.slice(1).join(' ') : parts.at(-1);
};

const hexColor = (c, fallback) => (c && /^[0-9a-f]{6}$/i.test(c) ? `#${c}` : fallback);

function pitchTeam(lineup, { top, height, flip, fallback }) {
  const rows = placePlayers(lineup);
  const maxRow = Math.max(...rows.keys());
  const color = hexColor(lineup.team.colors?.player?.primary, fallback);
  const numberColor = hexColor(lineup.team.colors?.player?.number, '#111111');
  const PX = 70;
  const PW = W - 2 * PX;
  let out = '';
  for (const [r, list] of rows) {
    const step = (height - 190) / Math.max(maxRow - 1, 1); // 70 від воріт, 120 від центру поля
    const y = flip ? top + 70 + (r - 1) * step : top + height - 70 - (r - 1) * step;
    const ordered = flip ? [...list].reverse() : list;
    ordered.forEach(({ p }, i) => {
      const x = PX + (PW * (i + 1)) / (ordered.length + 1);
      out += `<circle cx="${x}" cy="${y}" r="30" fill="${color}" stroke="#fff" stroke-width="3"/>`;
      out += text(x, y + 8, p.number ?? '', { size: 22, weight: 800, color: numberColor });
      out += `<rect x="${x - 86}" y="${y + 36}" width="172" height="30" rx="15" fill="#000" opacity="0.35"/>`;
      out += text(x, y + 58, surname(p.name), { size: 19, weight: 700, maxWidth: 164 });
    });
  }
  return out;
}

function pitchLines(top, height) {
  const x = 40;
  const w = W - 80;
  const mid = top + height / 2;
  const line = 'fill="none" stroke="#fff" stroke-opacity="0.35" stroke-width="3"';
  const boxW = 520;
  const smallW = 240;
  return (
    `<rect x="${x}" y="${top}" width="${w}" height="${height}" rx="12" ${line}/>` +
    `<line x1="${x}" y1="${mid}" x2="${x + w}" y2="${mid}" stroke="#fff" stroke-opacity="0.35" stroke-width="3"/>` +
    `<circle cx="${W / 2}" cy="${mid}" r="90" ${line}/>` +
    `<rect x="${(W - boxW) / 2}" y="${top}" width="${boxW}" height="150" ${line}/>` +
    `<rect x="${(W - smallW) / 2}" y="${top}" width="${smallW}" height="55" ${line}/>` +
    `<rect x="${(W - boxW) / 2}" y="${top + height - 150}" width="${boxW}" height="150" ${line}/>` +
    `<rect x="${(W - smallW) / 2}" y="${top + height - 55}" width="${smallW}" height="55" ${line}/>`
  );
}

export async function renderLineupCard({ match, lineups, isLive }) {
  const [home, away] = lineups;
  const [homeCrest, awayCrest] = await Promise.all([loadCrest(match.homeTeam.crest), loadCrest(match.awayTeam.crest)]);
  const status = isLive ? 'LIVE' : match.status === 'FINISHED' ? 'завершено' : formatDate(match.utcDate);

  // Шапка: гості зверху (як на полі), господарі знизу — тут лише назви з формаціями
  let body =
    text(W / 2, 64, 'СКЛАДИ НА МАТЧ', { size: 30, weight: 800, color: C.gold, spacing: 3 }) +
    text(W / 2, 100, `${match.competition?.name || ''} · ${status}`, { size: 20, weight: 500, color: isLive ? C.red : C.muted });

  const teamBar = (y, lineup, team, crestUri, fallback) => {
    const color = hexColor(lineup.team.colors?.player?.primary, fallback);
    return (
      (crestUri ? `<image href="${crestUri}" x="48" y="${y - 26}" width="52" height="52" preserveAspectRatio="xMidYMid meet"/>` : '') +
      `<circle cx="126" cy="${y}" r="10" fill="${color}" stroke="#fff" stroke-width="2"/>` +
      text(148, y + 10, teamName(team), { size: 30, weight: 800, anchor: 'start', maxWidth: 700 }) +
      (lineup.formation ? text(W - 48, y + 10, lineup.formation, { size: 28, weight: 800, color: C.gold, anchor: 'end' }) : '')
    );
  };

  const PITCH_TOP = 200;
  const PITCH_H = 1500;
  body += teamBar(156, away, match.awayTeam, awayCrest, C.teal);
  body += pitchLines(PITCH_TOP, PITCH_H);
  body += pitchTeam(away, { top: PITCH_TOP, height: PITCH_H / 2, flip: true, fallback: C.teal });
  body += pitchTeam(home, { top: PITCH_TOP + PITCH_H / 2, height: PITCH_H / 2, flip: false, fallback: C.gold });
  let y = PITCH_TOP + PITCH_H + 56;
  body += teamBar(y, home, match.homeTeam, homeCrest, C.gold);

  // Запасні і тренери — двома колонками
  y += 64;
  const colX = [48, W / 2 + 12];
  let maxY = y;
  [home, away].forEach((lineup, k) => {
    let cy = y;
    body += text(colX[k], cy, `ЗАПАСНІ · ${teamName(k ? match.awayTeam : match.homeTeam)}`.toUpperCase(), { size: 18, weight: 800, color: C.gold, anchor: 'start', spacing: 2, maxWidth: W / 2 - 70 });
    cy += 38;
    for (const { player: p } of lineup.substitutes || []) {
      body += text(colX[k], cy, `${p.number ?? ''}`.padStart(2, ' '), { size: 20, weight: 800, color: C.muted, anchor: 'start' });
      body += text(colX[k] + 44, cy, p.name, { size: 20, weight: 600, anchor: 'start', maxWidth: W / 2 - 110 });
      cy += 32;
    }
    if (lineup.coach?.name) {
      cy += 10;
      body += text(colX[k], cy, `Тренер: ${lineup.coach.name}`, { size: 20, weight: 600, color: C.muted, anchor: 'start', maxWidth: W / 2 - 70 });
      cy += 32;
    }
    maxY = Math.max(maxY, cy);
  });
  return toPng(svgDoc(maxY + 60, body));
}

// ---------- ⭐ Мої команди ----------

export async function renderFavoritesCard(teams) {
  const crests = await Promise.all(teams.map((t) => loadCrest(t.crest)));
  let body = listHeader('Мої команди', `${teams.length} з 5`);
  const TILE_W = (W - 96 - 2 * 24) / 3;
  const TILE_H = 230;
  teams.forEach((t, i) => {
    const x = 48 + (i % 3) * (TILE_W + 24);
    const y = 130 + Math.floor(i / 3) * (TILE_H + 24);
    const cx = x + TILE_W / 2;
    body += `<rect x="${x}" y="${y}" width="${TILE_W}" height="${TILE_H}" rx="22" fill="#fff" opacity="0.06"/>`;
    body += `<rect x="${x}" y="${y}" width="${TILE_W}" height="${TILE_H}" rx="22" fill="none" stroke="${C.gold}" stroke-opacity="0.35" stroke-width="2"/>`;
    body += crest(cx, y + 92, 110, crests[i], t);
    body += text(cx, y + 196, teamName(t), { size: 26, weight: 800, maxWidth: TILE_W - 24 });
  });
  const rows = Math.ceil(teams.length / 3);
  const y = 130 + rows * (TILE_H + 24) + 20;
  body += text(W / 2, y + 10, 'нагадування · склади · голи · фінальний рахунок', { size: 22, weight: 600, color: C.gold });
  return toPng(svgDoc(y + 80, body));
}

// ---------- 🏆 Таблиця прогнозистів ----------

export async function renderLeaderboardCard(rows, { title = 'Таблиця прогнозистів', subtitle = 'гра «Вгадай рахунок»' } = {}) {
  const list = rows.slice(0, 15);
  const ROW = 66;
  let body = listHeader(title, subtitle);
  const head = 150;
  const COLS = [['ТОЧНІ', 760], ['ВГАДАНІ', 890], ['МАТЧІ', 1010], ['ОЧКИ', 1120]];
  for (const [label, x] of COLS) body += text(x, head, label, { size: 18, weight: 800, color: label === 'ОЧКИ' ? C.gold : C.muted, spacing: 1 });
  list.forEach((r, i) => {
    const y = head + 20 + i * ROW;
    const mid = y + ROW / 2;
    if (i % 2 === 0) body += `<rect x="40" y="${y}" width="${W - 80}" height="${ROW}" rx="14" fill="#fff" opacity="0.045"/>`;
    body += i < 3
      ? `<circle cx="88" cy="${mid}" r="20" fill="${PODIUM[i]}"/>` + text(88, mid + 8, i + 1, { size: 22, weight: 800, color: '#1a1a1a' })
      : text(88, mid + 8, i + 1, { size: 24, weight: 800, color: C.muted });
    body += text(136, mid + 9, r.name, { size: 26, weight: 700, anchor: 'start', maxWidth: 540 });
    body += text(760, mid + 9, r.exact, { size: 24, weight: 700, color: C.white });
    body += text(890, mid + 9, r.outcome, { size: 24, weight: 700, color: C.white });
    body += text(1010, mid + 9, r.played, { size: 24, weight: 600, color: C.muted });
    body += text(1120, mid + 11, r.points, { size: 32, weight: 800, color: C.gold });
  });
  return toPng(svgDoc(head + 20 + list.length * ROW + 70, body));
}

// ---------- 🏆 Екран ліги: логотип, назва і лідери таблиці ----------

export async function renderLeagueCard({ code, leaders = [] }) {
  const league = MENU_LEAGUES.find((l) => l.code === code);
  const [logo, ...crests] = await Promise.all([loadCrest(league?.logo), ...leaders.map((r) => loadCrest(r.team.crest))]);
  const accent = league?.cup ? C.teal : C.gold;

  let body = `<circle cx="170" cy="170" r="110" fill="${league?.dark ? '#0b1f3a' : '#fff'}"/>`;
  body += logo
    ? `<image href="${logo}" x="95" y="95" width="150" height="150" preserveAspectRatio="xMidYMid meet"/>`
    : text(170, 184, code, { size: 44, weight: 800, color: C.bgTop });
  body += text(320, 150, league?.title || code, { size: 52, weight: 800, anchor: 'start', maxWidth: 840 });
  body += text(322, 196, (league?.sub || '').toUpperCase(), { size: 22, weight: 700, color: accent, anchor: 'start', spacing: 4 });
  body += text(322, 240, 'таблиця · бомбардири · розклад · результати', { size: 22, weight: 500, color: C.muted, anchor: 'start' });

  let y = 330;
  if (leaders.length) {
    body += sectionTitle(y, 'ЛІДЕРИ');
    y += 36;
    leaders.forEach((r, i) => {
      const mid = y + 32;
      body += `<rect x="40" y="${y}" width="${W - 80}" height="64" rx="14" fill="#fff" opacity="0.05"/>`;
      body += `<circle cx="88" cy="${mid}" r="20" fill="${PODIUM[i]}"/>` + text(88, mid + 8, r.position, { size: 22, weight: 800, color: '#1a1a1a' });
      body += crests[i] ? `<image href="${crests[i]}" x="128" y="${mid - 20}" width="40" height="40" preserveAspectRatio="xMidYMid meet"/>` : '';
      body += text(188, mid + 9, teamName(r.team), { size: 26, weight: 700, anchor: 'start', maxWidth: 700 });
      body += text(W - 210, mid + 8, `${r.playedGames} м.`, { size: 20, weight: 600, color: C.muted });
      body += text(W - 90, mid + 10, `${r.points}`, { size: 30, weight: 800, color: C.gold });
      y += 74;
    });
    y += 10;
  }
  return toPng(svgDoc(y + 50, body));
}

// ---------- ⚙️ Налаштування ----------

function toggleTile(x, y, w, label, on) {
  const pillW = 120;
  return (
    `<rect x="${x}" y="${y}" width="${w}" height="120" rx="22" fill="#fff" opacity="0.06"/>` +
    text(x + w / 2, y + 48, label, { size: w < 300 ? 22 : 26, weight: 700, maxWidth: w - 20 }) +
    `<rect x="${x + (w - pillW) / 2}" y="${y + 68}" width="${pillW}" height="36" rx="18" fill="${on ? C.green : '#475569'}"/>` +
    text(x + w / 2, y + 93, on ? 'УВІМК.' : 'ВИМК.', { size: 18, weight: 800, spacing: 1 })
  );
}

export async function renderSettingsCard({ city, now, remind, digest, lineups, goals, final, predict = true }) {
  let body =
    text(48, 82, 'НАЛАШТУВАННЯ', { size: 40, weight: 800, color: C.gold, anchor: 'start', spacing: 3 }) +
    text(W - 48, 82, `зараз ${now}`, { size: 22, weight: 500, color: C.muted, anchor: 'end' });

  // Три великі плитки: часовий пояс, нагадування, ранковий дайджест
  const half = (W - 96 - 48) / 3;
  const bigTile = (x, label, value) =>
    `<rect x="${x}" y="130" width="${half}" height="150" rx="22" fill="#fff" opacity="0.06"/>` +
    `<rect x="${x}" y="130" width="${half}" height="150" rx="22" fill="none" stroke="${C.gold}" stroke-opacity="0.35" stroke-width="2"/>` +
    text(x + half / 2, 182, label, { size: 20, weight: 700, color: C.muted, spacing: 2 }) +
    text(x + half / 2, 242, value, { size: 36, weight: 800, color: C.gold, maxWidth: half - 30 });
  body += bigTile(48, 'ЧАСОВИЙ ПОЯС', city);
  body += bigTile(48 + half + 24, 'НАГАДУВАННЯ', remind);
  body += bigTile(48 + 2 * (half + 24), 'ДАЙДЖЕСТ', digest);

  body += sectionTitle(340, 'СПОВІЩЕННЯ ПРО МОЇ КОМАНДИ');
  const quarter = (W - 96 - 3 * 20) / 4;
  [['Склади на матч', lineups], ['Голи', goals], ['Фінальний рахунок', final], ['Нагадати прогноз', predict]].forEach(([label, on], i) => {
    body += toggleTile(48 + i * (quarter + 20), 380, quarter, label, on);
  });

  body += text(W / 2, 560, 'Натискай кнопки нижче, щоб змінити. У групі налаштування спільні.', { size: 20, weight: 500, color: C.muted });
  return toPng(svgDoc(640, body));
}

// ---------- 🎯 Вгадай рахунок ----------

let predictPng = null;

export async function renderPredictIntroCard() {
  if (predictPng) return predictPng;
  let body =
    text(W / 2, 96, 'ВГАДАЙ РАХУНОК', { size: 52, weight: 800, color: C.gold, spacing: 4 }) +
    text(W / 2, 140, 'обери лігу, потім матч — і напиши свій прогноз', { size: 24, weight: 500, color: C.muted });

  const half = (W - 96 - 24) / 2;
  const rule = (x, points, unit, label, color) =>
    `<rect x="${x}" y="190" width="${half}" height="210" rx="22" fill="#fff" opacity="0.06"/>` +
    `<rect x="${x}" y="190" width="${half}" height="210" rx="22" fill="none" stroke="${color}" stroke-opacity="0.5" stroke-width="2"/>` +
    text(x + half / 2, 300, points, { size: 92, weight: 800, color }) +
    text(x + half / 2, 340, unit, { size: 24, weight: 800, color, spacing: 3 }) +
    text(x + half / 2, 378, label, { size: 22, weight: 600, color: C.white });
  body += rule(48, '3', 'ОЧКИ', 'точний рахунок', C.gold);
  body += rule(48 + half + 24, '1', 'ОЧКО', 'переможець або нічия', C.teal);

  body += `<rect x="48" y="430" width="${W - 96}" height="76" rx="22" fill="${C.gold}" opacity="0.12"/>`;
  body += text(W / 2, 478, 'Прогноз приймається до початку матчу · можна змінювати', { size: 23, weight: 700, color: C.gold });
  predictPng = await toPng(svgDoc(590, body));
  return predictPng;
}

// ---------- ✍️ Підказки «напиши назву клубу» ----------

const PROMPT_CARDS = {
  team: { icon: 'shield', title: 'КАРТКА КОМАНДИ', sub: 'форма · останні результати · найближчі матчі', example: 'Арсенал' },
  squad: { icon: 'squad', title: 'СКЛАД КОМАНДИ', sub: 'усі гравці за позиціями, вік і номери', example: 'Барселона' },
  lineup: { icon: 'pitch', title: 'СКЛАД НА МАТЧ', sub: 'розстановка на полі · запасні · тренери', example: 'Ювентус', note: 'склади оголошують приблизно за годину до початку' },
  details: { icon: 'ball', title: 'ДЕТАЛІ МАТЧУ', sub: 'голи · картки · статистика', example: 'Реал Мадрид' },
  player: { icon: 'player', title: 'ГРАВЕЦЬ', sub: 'фото · клуб · позиція · вік · голи в сезоні', example: 'Мбаппе', hint: 'Напиши прізвище гравця' },
  compare: { icon: 'vs', title: 'ПОРІВНЯННЯ', sub: 'форма · місце в таблиці · очні матчі · шанси', example: 'Арсенал - Челсі', hint: 'Напиши дві команди через дефіс' },
};

// Додаткові іконки до featureIcon
function promptIcon(kind, cx, cy) {
  const g = C.gold;
  if (kind === 'shield') {
    return `<path d="M${cx} ${cy - 32} L${cx + 28} ${cy - 20} L${cx + 24} ${cy + 10} Q${cx + 16} ${cy + 28} ${cx} ${cy + 36} Q${cx - 16} ${cy + 28} ${cx - 24} ${cy + 10} L${cx - 28} ${cy - 20} Z" fill="${g}"/>`;
  }
  if (kind === 'player') {
    return `<circle cx="${cx}" cy="${cy - 14}" r="15" fill="${g}"/><path d="M${cx - 28} ${cy + 34} Q${cx - 28} ${cy + 6} ${cx} ${cy + 6} Q${cx + 28} ${cy + 6} ${cx + 28} ${cy + 34} Z" fill="${g}"/>`;
  }
  if (kind === 'pitch') {
    const line = `fill="none" stroke="${g}" stroke-width="4"`;
    return `<rect x="${cx - 24}" y="${cy - 34}" width="48" height="68" rx="4" ${line}/><line x1="${cx - 24}" y1="${cy}" x2="${cx + 24}" y2="${cy}" stroke="${g}" stroke-width="4"/><circle cx="${cx}" cy="${cy}" r="9" ${line}/>`;
  }
  if (kind === 'ball') {
    return `<circle cx="${cx}" cy="${cy}" r="30" fill="#fff"/><polygon points="${[0, 1, 2, 3, 4].map((i) => {
      const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
      return `${(cx + 11 * Math.cos(a)).toFixed(1)},${(cy + 11 * Math.sin(a)).toFixed(1)}`;
    }).join(' ')}" fill="#1a1a1a"/>`;
  }
  return featureIcon(kind, cx, cy);
}

const promptCache = new Map();

export async function renderPromptCard(mode) {
  if (promptCache.has(mode)) return promptCache.get(mode);
  const p = PROMPT_CARDS[mode];
  let body = `<circle cx="140" cy="140" r="80" fill="#fff" opacity="0.08"/>` + promptIcon(p.icon, 140, 140);
  body += text(260, 130, p.title, { size: 46, weight: 800, color: C.gold, anchor: 'start', spacing: 2, maxWidth: 900 });
  body += text(262, 176, p.sub, { size: 24, weight: 500, color: C.muted, anchor: 'start', maxWidth: 900 });

  let y = 270;
  body += `<rect x="48" y="${y}" width="${W - 96}" height="110" rx="22" fill="${C.gold}" opacity="0.12"/>`;
  body += text(84, y + 46, p.hint || 'Напиши назву клубу', { size: 26, weight: 700, anchor: 'start' });
  body += text(84, y + 84, 'наприклад:', { size: 20, weight: 500, color: C.muted, anchor: 'start' });
  const chipW = p.example.length * 17 + 60;
  body += `<rect x="${W - 84 - chipW}" y="${y + 30}" width="${chipW}" height="50" rx="25" fill="${C.gold}"/>`;
  body += text(W - 84 - chipW / 2, y + 64, p.example, { size: 24, weight: 800, color: '#1a1a1a' });
  y += 110;
  if (p.note) {
    body += text(W / 2, y + 50, p.note, { size: 21, weight: 500, color: C.muted });
    y += 50;
  }
  const png = await toPng(svgDoc(y + 90, body));
  promptCache.set(mode, png);
  return png;
}

// ---------- ℹ️ «Матчу немає», «склади ще не оголошені» ----------
// Емблема й назва команди, повідомлення і (якщо є) рядок з матчем

export async function renderInfoCard({ team, title, message, match, matchLabel }) {
  const own = await loadCrest(team.crest);
  let body = crest(118, 112, 120, own, team);
  body += text(210, 104, team.name, { size: 42, weight: 800, anchor: 'start', maxWidth: 900 });
  body += text(212, 146, title.toUpperCase(), { size: 20, weight: 800, color: C.gold, anchor: 'start', spacing: 3 });

  let y = 220;
  body += `<rect x="48" y="${y}" width="${W - 96}" height="100" rx="22" fill="#fff" opacity="0.06"/>`;
  body += text(W / 2, y + 60, message, { size: 26, weight: 600, maxWidth: W - 140 });
  y += 140;
  if (match) {
    const crests = await Promise.all([loadCrest(match.homeTeam.crest), loadCrest(match.awayTeam.crest)]);
    body += sectionTitle(y, matchLabel || 'НАСТУПНИЙ МАТЧ');
    y += 36;
    const [date, time] = shortDate(match.utcDate, true).split(', ');
    body += matchRow(y, match, crests, {
      left: date,
      center: 'rgba(255,255,255,0.1)',
      centerColor: C.gold,
      centerText: time,
      note: match.competition?.name,
    });
    y += 74;
  }
  return toPng(svgDoc(y + 60, body));
}

// ---------- ☀️ Дайджест «Сьогодні грають» ----------

// title — «СЬОГОДНІ» для анонсу, «РЕЗУЛЬТАТИ» для підсумків дня в каналі
export async function renderDigestCard({ dateLabel, favorites, groups, more, title = 'СЬОГОДНІ' }) {
  const flat = [...favorites, ...groups.flatMap(([, list]) => list)];
  const crests = await crestPairs(flat);
  let body =
    text(48, 82, title, { size: 40, weight: 800, color: C.gold, anchor: 'start', spacing: 3 }) +
    text(W - 48, 82, `${dateLabel} · ${cityOfTz()}`, { size: 22, weight: 500, color: C.muted, anchor: 'end', maxWidth: 700 });
  let y = 150;
  let i = 0;
  const rows = (list) => {
    for (const m of list) {
      const live = m.status === 'IN_PLAY' || m.status === 'PAUSED';
      const finished = m.status === 'FINISHED';
      const score = `${m.score.fullTime.home ?? 0} : ${m.score.fullTime.away ?? 0}`;
      body += matchRow(y, m, crests[i++], {
        left: live ? 'LIVE' : finished && title === 'СЬОГОДНІ' ? 'фінал' : '',
        leftColor: live ? C.red : C.muted,
        center: live ? C.red : finished ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.1)',
        centerColor: live || finished ? C.white : C.gold,
        centerText: live || finished ? score : timeOf(m.utcDate),
      });
      y += 74;
    }
    y += 24;
  };
  if (favorites.length) {
    body += sectionTitle(y, '⭐ ТВОЇ КОМАНДИ'.replace(/^[^\p{L}]+/u, ''));
    y += 36;
    rows(favorites);
  }
  for (const [name, list] of groups) {
    body += sectionTitle(y, name.toUpperCase());
    y += 36;
    rows(list);
  }
  if (more > 0) {
    const label = title === 'СЬОГОДНІ' ? `ще матчів сьогодні: ${more} — дивись розклад ліг` : `і ще матчів: ${more}`;
    body += text(W / 2, y + 6, label, { size: 22, weight: 600, color: C.muted });
    y += 36;
  }
  return toPng(svgDoc(y + 50, body));
}

// ---------- 👤 Картка гравця ----------

export async function renderPlayerCard({ player, team, stats, position, country }) {
  const [photo, teamCrest] = await Promise.all([
    loadCrest(player.strCutout || player.strRender || player.strThumb),
    loadCrest(team?.crest),
  ]);
  const H = 640;
  let body = '';
  // Фото гравця ліворуч на світлому «прожекторі»
  body += `<defs><radialGradient id="spot" cx="0.5" cy="0.45" r="0.6"><stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>`;
  body += `<rect x="30" y="30" width="440" height="${H - 60}" rx="24" fill="url(#spot)"/>`;
  if (photo) body += `<image href="${photo}" x="40" y="40" width="420" height="${H - 90}" preserveAspectRatio="xMidYMax meet"/>`;
  else body += text(250, H / 2, (player.strPlayer || '?').slice(0, 1), { size: 180, weight: 800, color: C.gold });
  if (player.strNumber) body += text(80, 120, player.strNumber, { size: 80, weight: 800, color: C.gold, anchor: 'start' });

  const X = 510;
  body += text(X, 110, player.strPlayer, { size: 46, weight: 800, anchor: 'start', maxWidth: W - X - 48 });
  let y = 160;
  if (team || player.strTeam) {
    if (teamCrest) body += `<image href="${teamCrest}" x="${X}" y="${y - 30}" width="40" height="40" preserveAspectRatio="xMidYMid meet"/>`;
    body += text(X + (teamCrest ? 54 : 0), y, team?.name || player.strTeam, { size: 28, weight: 700, color: C.gold, anchor: 'start', maxWidth: 600 });
    y += 54;
  }

  // Плитки з фактами
  const age = player.dateBorn ? ageOf({ dateOfBirth: player.dateBorn }) : null;
  const facts = [
    ['ПОЗИЦІЯ', position],
    ['КРАЇНА', country],
    ['ВІК', age ? `${age} р.` : null],
    ['ЗРІСТ', parseFloat(player.strHeight) > 1 ? `${parseFloat(player.strHeight).toFixed(2)} м` : null],
  ].filter(([, v]) => v);
  const TW = (W - X - 48 - 16) / 2;
  facts.forEach(([label, value], i) => {
    const tx = X + (i % 2) * (TW + 16);
    const ty = y + Math.floor(i / 2) * 96;
    body += `<rect x="${tx}" y="${ty}" width="${TW}" height="84" rx="16" fill="#fff" opacity="0.06"/>`;
    body += text(tx + 20, ty + 32, label, { size: 16, weight: 800, color: C.muted, anchor: 'start', spacing: 2 });
    body += text(tx + 20, ty + 66, value, { size: 24, weight: 700, anchor: 'start', maxWidth: TW - 36 });
  });
  y += Math.ceil(facts.length / 2) * 96 + 20;

  // Голи в сезоні
  if (stats.length) {
    body += text(X, y + 10, 'У ЦЬОМУ СЕЗОНІ', { size: 18, weight: 800, color: C.gold, anchor: 'start', spacing: 3 });
    y += 30;
    for (const s of stats.slice(0, 3)) {
      body += `<rect x="${X}" y="${y}" width="${W - X - 48}" height="56" rx="14" fill="#fff" opacity="0.05"/>`;
      body += text(X + 20, y + 36, s.league, { size: 22, weight: 700, anchor: 'start', maxWidth: 300 });
      body += text(W - 230, y + 37, `${s.goals} гол.`, { size: 24, weight: 800, color: C.gold });
      body += text(W - 110, y + 36, `${s.assists} пас.`, { size: 22, weight: 700, color: C.muted });
      y += 64;
    }
  } else {
    body += text(X, y + 30, 'Голів у топ-лігах цього сезону поки немає в статистиці', { size: 18, weight: 500, color: C.muted, anchor: 'start', maxWidth: W - X - 48 });
    y += 40;
  }
  return toPng(svgDoc(Math.max(H, y + 70), body));
}

// ---------- 🏆 Плей-оф Ліги чемпіонів ----------

const STAGE_NAMES = {
  FINAL: 'ФІНАЛ',
  SEMI_FINALS: 'ПІВФІНАЛ',
  QUARTER_FINALS: 'ЧВЕРТЬФІНАЛ',
  LAST_16: '1/8 ФІНАЛУ',
  PLAYOFFS: 'РАУНД ПЛЕЙ-ОФ',
};

// Матчі → пари (двоматчеве протистояння), з сумою голів і переможцем
function buildTies(matches) {
  const ties = new Map();
  for (const m of matches) {
    const key = `${m.stage}:${[m.homeTeam.id, m.awayTeam.id].sort().join('-')}`;
    if (!ties.has(key)) ties.set(key, { stage: m.stage, legs: [] });
    ties.get(key).legs.push(m);
  }
  return [...ties.values()].map((tie) => {
    tie.legs.sort((a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate));
    const first = tie.legs[0];
    const [a, b] = [first.homeTeam, first.awayTeam];
    let ga = 0;
    let gb = 0;
    let played = 0;
    for (const leg of tie.legs) {
      const { home, away } = leg.score.fullTime;
      if (home === null || home === undefined) continue;
      played++;
      if (leg.homeTeam.id === a.id) [ga, gb] = [ga + home, gb + away];
      else [ga, gb] = [ga + away, gb + home];
    }
    const last = tie.legs.at(-1);
    let winner = null;
    if (last.status === 'FINISHED' && tie.legs.every((l) => l.status === 'FINISHED')) {
      if (ga !== gb) winner = ga > gb ? a.id : b.id;
      else if (last.score.winner) winner = last.score.winner === 'HOME_TEAM' ? last.homeTeam.id : last.awayTeam.id;
    }
    return { ...tie, a, b, ga, gb, played, winner, next: tie.legs.find((l) => l.status !== 'FINISHED') };
  });
}

function tieRow(y, tie, crestA, crestB) {
  const mid = y + 32;
  const colorOf = (team) => (!tie.winner ? C.white : tie.winner === team.id ? C.gold : C.muted);
  let row = `<rect x="40" y="${y}" width="${W - 80}" height="64" rx="14" fill="#fff" opacity="0.045"/>`;
  const legs = tie.legs
    .filter((l) => l.score.fullTime.home !== null && l.score.fullTime.home !== undefined)
    .map((l) => (l.homeTeam.id === tie.a.id ? `${l.score.fullTime.home}:${l.score.fullTime.away}` : `${l.score.fullTime.away}:${l.score.fullTime.home}`));
  const left = legs.length > 1 ? legs.join(' · ') : !tie.played && tie.next ? shortDate(tie.next.utcDate) : '';
  row += text(64, mid + 8, left, { size: 18, weight: 600, color: C.muted, anchor: 'start' });
  row += text(W / 2 - 128, mid + 9, teamName(tie.a), { size: 26, weight: tie.winner === tie.a.id ? 800 : 700, color: colorOf(tie.a), anchor: 'end', maxWidth: 300 });
  row += crestA ? `<image href="${crestA}" x="${W / 2 - 104}" y="${mid - 19}" width="38" height="38" preserveAspectRatio="xMidYMid meet"/>` : '';
  row += `<rect x="${W / 2 - 52}" y="${mid - 22}" width="104" height="44" rx="12" fill="${tie.winner ? C.gold : 'rgba(255,255,255,0.12)'}"/>`;
  row += text(W / 2, mid + 9, tie.played ? `${tie.ga} : ${tie.gb}` : 'VS', { size: 24, weight: 800, color: tie.winner ? '#1a1a1a' : C.white });
  row += crestB ? `<image href="${crestB}" x="${W / 2 + 66}" y="${mid - 19}" width="38" height="38" preserveAspectRatio="xMidYMid meet"/>` : '';
  row += text(W / 2 + 128, mid + 9, teamName(tie.b), { size: 26, weight: tie.winner === tie.b.id ? 800 : 700, color: colorOf(tie.b), anchor: 'start', maxWidth: 300 });
  return row;
}

export async function renderBracketCard({ matches, table = [], season }) {
  let body = listHeader('Ліга чемпіонів', season ? `плей-оф · сезон ${season}` : 'плей-оф');
  let y = 150;

  if (matches.length) {
    const ties = buildTies(matches);
    const crests = await Promise.all(ties.map((t) => Promise.all([loadCrest(t.a.crest), loadCrest(t.b.crest)])));
    // Найсвіжіша стадія — зверху
    for (const stage of [...Object.keys(STAGE_NAMES)]) {
      const list = ties.map((t, i) => [t, i]).filter(([t]) => t.stage === stage);
      if (!list.length) continue;
      body += sectionTitle(y, STAGE_NAMES[stage]);
      y += 36;
      for (const [tie, i] of list) {
        body += tieRow(y, tie, ...crests[i]);
        y += 74;
      }
      y += 24;
    }
    body += text(W / 2, y + 6, 'золотим — хто пройшов далі · ліворуч — рахунки обох матчів', { size: 20, weight: 500, color: C.muted });
    return toPng(svgDoc(y + 70, body));
  }

  // Плей-оф ще не почався: хто куди проходить з основного етапу
  body += `<rect x="48" y="${y}" width="${W - 96}" height="90" rx="22" fill="${C.gold}" opacity="0.12"/>`;
  body += text(W / 2, y + 38, 'Плей-оф стартує в лютому', { size: 28, weight: 800, color: C.gold });
  body += text(W / 2, y + 72, '1–8 місця — одразу в 1/8 фіналу · 9–24 — раунд плей-оф · 25+ — вибувають', { size: 20, weight: 500, color: C.muted });
  y += 130;
  const crests = await Promise.all(table.slice(0, 24).map((r) => loadCrest(r.team.crest)));
  const block = (title, from, to, color) => {
    const list = table.slice(from, to);
    if (!list.length) return;
    body += sectionTitle(y, title);
    y += 40;
    const COLS = 4;
    const CW = (W - 96) / COLS;
    list.forEach((r, k) => {
      const x = 48 + (k % COLS) * CW;
      const top = y + Math.floor(k / COLS) * 70;
      body += `<rect x="${x}" y="${top}" width="${CW - 12}" height="58" rx="14" fill="#fff" opacity="0.05"/>`;
      body += text(x + 26, top + 37, r.position, { size: 20, weight: 800, color });
      body += crests[from + k] ? `<image href="${crests[from + k]}" x="${x + 50}" y="${top + 11}" width="36" height="36" preserveAspectRatio="xMidYMid meet"/>` : '';
      body += text(x + 96, top + 37, teamName(r.team), { size: 20, weight: 700, anchor: 'start', maxWidth: CW - 120 });
    });
    y += Math.ceil(list.length / COLS) * 70 + 30;
  };
  block('ОДРАЗУ В 1/8 ФІНАЛУ (ЗАРАЗ)', 0, 8, C.green);
  block('РАУНД ПЛЕЙ-ОФ (ЗАРАЗ)', 8, 24, '#3b82f6');
  return toPng(svgDoc(y + 40, body));
}

// ---------- 📰 Новини для каналу ----------

// Розбиває текст на рядки, що влазять у ширину (ширину букви оцінюємо приблизно)
function wrapLines(value, maxWidth, size, maxLines) {
  const maxChars = Math.floor(maxWidth / (size * 0.56));
  const lines = [];
  let line = '';
  for (const word of String(value).split(/\s+/)) {
    if (!line) line = word;
    else if ((line + ' ' + word).length <= maxChars) line += ' ' + word;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = fit(lines[maxLines - 1] + ' …', maxWidth, size * 0.9);
  }
  return lines;
}

// Маленький прапор України (емодзі шрифт не малює)
const uaFlag = (x, y) =>
  `<rect x="${x}" y="${y}" width="34" height="12" rx="2" fill="#0057b7"/>` +
  `<rect x="${x}" y="${y + 12}" width="34" height="12" rx="2" fill="#ffd700"/>`;

// items: [{ title, time: 'HH:MM', ukrainian }]
export async function renderNewsCard({ items, source, dateLabel }) {
  let body = listHeader('Новини футболу', `${dateLabel} · ${source}`);
  let y = 130;
  items.forEach((item, i) => {
    const lines = wrapLines(item.title, W - 260, 30, 3);
    const h = 40 + lines.length * 40 + 34;
    body += `<rect x="40" y="${y}" width="${W - 80}" height="${h}" rx="18" fill="#fff" opacity="0.05"/>`;
    body += `<circle cx="96" cy="${y + 50}" r="26" fill="${C.gold}"/>` + text(96, y + 60, String(i + 1), { size: 28, weight: 800, color: '#1a1a1a' });
    lines.forEach((line, j) => {
      body += text(150, y + 58 + j * 40, line, { size: 30, weight: 700, anchor: 'start' });
    });
    const metaY = y + 58 + lines.length * 40 + 2;
    const meta = item.source ? `${item.time} · ${item.source}` : item.time;
    body += text(150, metaY, meta, { size: 20, weight: 600, color: C.muted, anchor: 'start' });
    const flagX = 150 + meta.length * 11.5 + 20;
    if (item.ukrainian) body += uaFlag(flagX, metaY - 19) + text(flagX + 45, metaY, 'УКРАЇНЦІ', { size: 18, weight: 800, color: C.gold, anchor: 'start', spacing: 2 });
    y += h + 16;
  });
  body += text(W / 2, y + 26, 'Повні тексти — за посиланнями в описі поста', { size: 20, weight: 500, color: C.muted });
  return toPng(svgDoc(y + 90, body));
}

// ---------- 🔥 Гаряча новина ----------

// Одна важлива новина: червона позначка, великий заголовок, фото гравця праворуч (якщо знайшли)
export async function renderHotCard({ title, description, tag, time, source, photoUrl }) {
  const photo = photoUrl ? await loadCrest(photoUrl) : null;
  const H = 675;
  const textW = photo ? 690 : 760;
  let body = '';

  if (!photo) {
    // Без фото — великий напівпрозорий вогник праворуч
    body += `<g transform="translate(830 150) scale(9)" opacity="0.16"><path d="M8 40C-1 36-4 26 1 18c1 5 4 7 6 7C5 17 10 10 16 7c-1 6 2 9 5 12 3 3 4 9 0 15-2 3-6 6-13 6z" fill="${C.red}"/></g>`;
  } else {
    body += `<defs><radialGradient id="hotspot" cx="0.5" cy="0.5" r="0.55"><stop offset="0" stop-color="${C.red}" stop-opacity="0.35"/><stop offset="1" stop-color="${C.red}" stop-opacity="0"/></radialGradient></defs>`;
    body += `<circle cx="975" cy="400" r="300" fill="url(#hotspot)"/>`;
    body += `<image href="${photo}" x="770" y="70" width="410" height="${H - 70}" preserveAspectRatio="xMidYMax meet"/>`;
  }

  // Позначки: ГАРЯЧЕ + тип новини
  const hotW = 190;
  body += `<rect x="48" y="48" width="${hotW}" height="48" rx="24" fill="${C.red}"/>`;
  body += `<path d="M78 86c-9-4-12-14-7-22 1 5 4 7 6 7-2-8 3-15 9-18-1 6 2 9 5 12 3 3 4 9 0 15-2 3-6 6-13 6z" fill="#fff"/>`;
  body += text(110, 81, 'ГАРЯЧЕ', { size: 24, weight: 800, anchor: 'start', spacing: 2 });
  if (tag) {
    const tagW = tag.length * 17 + 48;
    body += `<rect x="${48 + hotW + 14}" y="48" width="${tagW}" height="48" rx="24" fill="#fff" opacity="0.12"/>`;
    body += text(48 + hotW + 14 + tagW / 2, 81, tag, { size: 22, weight: 800, color: C.gold, spacing: 2 });
  }

  // Заголовок і короткий опис
  const titleLines = wrapLines(title, textW, 48, 4);
  let y = 175;
  for (const line of titleLines) {
    body += text(48, y, line, { size: 48, weight: 800, anchor: 'start' });
    y += 60;
  }
  if (description) {
    y += 10;
    for (const line of wrapLines(description, textW, 26, 4 - Math.max(0, titleLines.length - 2))) {
      body += text(48, y, line, { size: 26, weight: 500, color: C.muted, anchor: 'start' });
      y += 38;
    }
  }
  body += text(48, H - 48, `${time} · ${source}`, { size: 22, weight: 600, color: C.muted, anchor: 'start' });
  return toPng(svgDoc(H, body));
}

// ---------- 🇺🇦 Українці в Європі за тиждень ----------

// rows: [{ ua, photo, team, teamLogo, apps, minutes, goals, assists, rating }]
export async function renderUkrainiansCard({ rows, weekLabel }) {
  const shown = rows.slice(0, 12);
  const [photos, logos] = await Promise.all([
    Promise.all(shown.map((r) => loadCrest(r.photo))),
    Promise.all(shown.map((r) => loadCrest(r.teamLogo))),
  ]);
  const ROW = 92;
  const COLS = [['ІГРИ', 700], ['ХВ', 790], ['ГОЛИ', 885], ['АСИСТ', 985], ['ОЦІНКА', 1090]];

  let body =
    uaFlag(48, 52) + `<rect x="48" y="52" width="46" height="32" rx="4" fill="none"/>` +
    text(98, 78, 'УКРАЇНЦІ В ЄВРОПІ', { size: 34, weight: 800, color: C.gold, anchor: 'start', spacing: 1 }) +
    text(W - 48, 78, weekLabel, { size: 22, weight: 500, color: C.muted, anchor: 'end' });
  for (const [label, x] of COLS) body += text(x, 140, label, { size: 18, weight: 800, color: C.muted, spacing: 2 });

  let y = 160;
  shown.forEach((r, i) => {
    const cy = y + ROW / 2;
    body += `<rect x="40" y="${y}" width="${W - 80}" height="${ROW - 10}" rx="16" fill="#fff" opacity="${i % 2 ? 0.035 : 0.06}"/>`;
    // Фото гравця в кружечку
    body += `<clipPath id="ph${i}"><circle cx="100" cy="${cy - 5}" r="32"/></clipPath><circle cx="100" cy="${cy - 5}" r="33" fill="#fff" opacity="0.12"/>`;
    if (photos[i]) body += `<image href="${photos[i]}" x="68" y="${cy - 37}" width="64" height="64" clip-path="url(#ph${i})" preserveAspectRatio="xMidYMid slice"/>`;
    body += text(150, cy - 10, r.ua, { size: 28, weight: 800, anchor: 'start', maxWidth: 420 });
    if (logos[i]) body += `<image href="${logos[i]}" x="150" y="${cy + 2}" width="24" height="24" preserveAspectRatio="xMidYMid meet"/>`;
    body += text(logos[i] ? 182 : 150, cy + 21, r.team, { size: 20, weight: 600, color: C.muted, anchor: 'start', maxWidth: 420 });

    const val = (x, v, color = C.white) => text(x, cy + 4, String(v), { size: 30, weight: 800, color });
    body += val(700, r.apps) + val(790, r.minutes, C.muted);
    body += val(885, r.goals, r.goals ? C.gold : C.muted) + val(985, r.assists, r.assists ? C.teal : C.muted);
    if (r.rating) {
      const color = r.rating >= 7.5 ? C.green : r.rating >= 6.5 ? '#a8841f' : '#64748b';
      body += `<rect x="1050" y="${cy - 24}" width="80" height="40" rx="12" fill="${color}"/>` + text(1090, cy + 4, r.rating.toFixed(1), { size: 24, weight: 800 });
    } else body += val(1090, '—', C.muted);
    y += ROW;
  });
  if (rows.length > shown.length) {
    body += text(W / 2, y + 20, `і ще ${rows.length - shown.length}`, { size: 22, weight: 600, color: C.muted });
    y += 40;
  }
  return toPng(svgDoc(y + 60, body));
}

// ---------- 🌙 Підсумки дня (для каналу) ----------

// sections: [[назва розділу, матч, примітка]] — розділи з однаковою назвою йдуть разом
export async function renderDaySummaryCard({ dateLabel, matches, goals, sections }) {
  const crests = await crestPairs(sections.map(([, m]) => m));
  let body =
    text(48, 82, 'ПІДСУМКИ ДНЯ', { size: 40, weight: 800, color: C.gold, anchor: 'start', spacing: 3 }) +
    text(W - 48, 82, dateLabel, { size: 22, weight: 500, color: C.muted, anchor: 'end', maxWidth: 600 });

  // Три плитки з цифрами
  const tiles = [['МАТЧІВ', matches], ['ГОЛІВ', goals], ['У СЕРЕДНЬОМУ', matches ? (goals / matches).toFixed(1) : '0']];
  const TW = (W - 96 - 2 * 24) / 3;
  tiles.forEach(([label, value], i) => {
    const x = 48 + i * (TW + 24);
    body += `<rect x="${x}" y="120" width="${TW}" height="120" rx="20" fill="#fff" opacity="0.06"/>`;
    body += text(x + TW / 2, 192, value, { size: 52, weight: 800, color: i === 1 ? C.gold : C.white });
    body += text(x + TW / 2, 224, label, { size: 16, weight: 800, color: C.muted, spacing: 2 });
  });

  let y = 290;
  let last = null;
  sections.forEach(([title, m, note], i) => {
    if (title !== last) {
      if (last) y += 34;
      body += sectionTitle(y, title);
      y += 36;
      last = title;
    }
    body += matchRow(y, m, crests[i], {
      center: 'rgba(255,255,255,0.14)',
      centerColor: C.white,
      centerText: `${m.score.fullTime.home ?? 0} : ${m.score.fullTime.away ?? 0}`,
      note: note || '',
    });
    y += 74;
  });
  if (!sections.length) {
    body += text(W / 2, y + 20, 'Спокійний день — без сенсацій і розгромів', { size: 24, weight: 600, color: C.muted });
    y += 50;
  }
  return toPng(svgDoc(y + 60, body));
}

// ---------- 👤 vs 👤 Порівняння гравців ----------

// a, b: { player (TheSportsDB), team, stats: [{league, goals, assists}], position, country }
export async function renderPlayerCompareCard(a, b) {
  const H = 860;
  const [photoA, photoB, crestA, crestB] = await Promise.all([
    loadCrest(a.player.strCutout || a.player.strRender || a.player.strThumb),
    loadCrest(b.player.strCutout || b.player.strRender || b.player.strThumb),
    loadCrest(a.team?.crest),
    loadCrest(b.team?.crest),
  ]);
  const sum = (p, k) => p.stats.reduce((s, x) => s + (x[k] || 0), 0);
  const age = (p) => (p.player.dateBorn ? ageOf({ dateOfBirth: p.player.dateBorn }) : null);
  const height = (p) => (parseFloat(p.player.strHeight) > 1 ? parseFloat(p.player.strHeight) : null);

  let body = `<defs><radialGradient id="spot" cx="0.5" cy="0.45" r="0.6"><stop offset="0" stop-color="#fff" stop-opacity="0.2"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>`;
  const side = (p, photo, teamCrest, cx) => {
    let s = `<rect x="${cx - 200}" y="40" width="400" height="330" rx="24" fill="url(#spot)"/>`;
    if (photo) s += `<image href="${photo}" x="${cx - 170}" y="50" width="340" height="320" preserveAspectRatio="xMidYMax meet"/>`;
    else s += text(cx, 260, (p.player.strPlayer || '?').slice(0, 1), { size: 150, weight: 800, color: C.gold });
    s += text(cx, 418, p.player.strPlayer, { size: 36, weight: 800, maxWidth: 480 });
    const club = p.team?.name || p.player.strTeam || '';
    if (teamCrest) s += `<image href="${teamCrest}" x="${cx - 16}" y="436" width="32" height="32" preserveAspectRatio="xMidYMid meet"/>`;
    s += text(cx, teamCrest ? 496 : 458, club, { size: 22, weight: 700, color: C.gold, maxWidth: 480 });
    return s;
  };
  body += side(a, photoA, crestA, 300) + side(b, photoB, crestB, 900);
  body += `<circle cx="${W / 2}" cy="220" r="44" fill="${C.gold}"/>` + text(W / 2, 234, 'VS', { size: 36, weight: 800, color: '#1a1a1a' });

  // Рядки порівняння: ліве значення · назва · праве значення; краще — золотим
  const rows = [
    ['ГОЛИ', sum(a, 'goals'), sum(b, 'goals'), true],
    ['АСИСТИ', sum(a, 'assists'), sum(b, 'assists'), true],
    ['ГОЛ + ПАС', sum(a, 'goals') + sum(a, 'assists'), sum(b, 'goals') + sum(b, 'assists'), true],
    ['ВІК', age(a), age(b), false],
    ['ЗРІСТ', height(a), height(b), false],
    ['ПОЗИЦІЯ', a.position, b.position, false],
    ['КРАЇНА', a.country, b.country, false],
  ].filter(([, x, y]) => x != null || y != null);
  let y = 530;
  for (const [label, x, z, higherBetter] of rows) {
    const fmt = (v) => (v == null || v === '' ? '—' : label === 'ЗРІСТ' ? `${v.toFixed(2)} м` : String(v));
    const better = higherBetter && typeof x === 'number' && typeof z === 'number' && x !== z ? (x > z ? 'a' : 'b') : null;
    body += `<rect x="40" y="${y}" width="${W - 80}" height="56" rx="14" fill="#fff" opacity="0.05"/>`;
    body += text(W / 2, y + 36, label, { size: 18, weight: 800, color: C.muted, spacing: 2 });
    body += text(300, y + 38, fmt(x), { size: 26, weight: 800, color: better === 'a' ? C.gold : C.white, maxWidth: 380 });
    body += text(900, y + 38, fmt(z), { size: 26, weight: 800, color: better === 'b' ? C.gold : C.white, maxWidth: 380 });
    y += 64;
  }
  body += text(W / 2, y + 24, 'голи й асисти — топ-ліги, поточний сезон', { size: 18, weight: 500, color: C.muted });
  return toPng(svgDoc(Math.max(H, y + 90), body));
}

// ---------- 🎬 Слайди для TikTok (1080×1920) ----------
// Каруселя «Матч дня»: питання → форма й цифри → шанси → заклик. Кнопки TikTok закривають
// правий край і низ (~400 px), тому важливе тримаємо вище й ближче до центру

const TW = 1080;
const TH = 1920;
const TX = 500; // центр вмісту: трохи лівіше, бо справа кнопки TikTok

function slide(index, total, body) {
  let stripes = '';
  for (let i = 1; i < 10; i += 2) stripes += `<rect x="${(i * TW) / 10}" width="${TW / 10}" height="${TH}" fill="#fff" opacity="0.035"/>`;
  const dots = Array.from({ length: total }, (_, i) =>
    `<rect x="${TX - (total * 60) / 2 + i * 60}" y="1440" width="44" height="8" rx="4" fill="${i === index ? C.gold : '#ffffff'}" opacity="${i === index ? 1 : 0.25}"/>`
  ).join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="${TH}" viewBox="0 0 ${TW} ${TH}">` +
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#12633a"/><stop offset="1" stop-color="${C.bgBottom}"/></linearGradient></defs>` +
    `<rect width="${TW}" height="${TH}" fill="url(#bg)"/>${stripes}` +
    // Логотип каналу: три золоті смуги + назва
    [0, 1, 2].map((i) => `<rect x="${TX - 170 + i * 22}" y="168" width="12" height="44" fill="${C.gold}"/>`).join('') +
    text(TX - 92, 204, 'ТРЕТІЙ ТАЙМ', { size: 36, weight: 800, anchor: 'start', spacing: 2 }) +
    text(TX, 262, `@${CHANNEL_HANDLE}`, { size: 32, weight: 700, color: C.gold }) + // напис на кожному слайді й кадрі відео
    body + dots + `</svg>`
  );
}

// Назва команди: довгу зменшуємо, а не обрізаємо
const bigName = (x, y, team, maxWidth, size) => {
  const value = teamName(team);
  const fitted = Math.min(size, Math.floor(maxWidth / (value.length * 0.66)));
  return text(x, y, value, { size: fitted, weight: 800 });
};

export async function renderTikTokSlides({ teamA, teamB, statsA, statsB, posA, posB, prediction: p }, { league, when, channel }) {
  const [a, b] = await Promise.all([loadCrest(teamA.crest), loadCrest(teamB.crest)]);
  const [LX, RX] = [270, 730];
  const heads = (y, size) =>
    crest(LX, y, size, a, teamA) + crest(RX, y, size, b, teamB) +
    bigName(LX, y + size * 0.62 + 64, teamA, 400, 46) + bigName(RX, y + size * 0.62 + 64, teamB, 400, 46);
  const title = (value, y = 340) => text(TX, y, value, { size: 64, weight: 800, color: C.gold, spacing: 2 });

  const first =
    title('МАТЧ ДНЯ') +
    text(TX, 410, league, { size: 34, weight: 700, color: C.muted, maxWidth: 800 }) +
    heads(690, 290) +
    text(TX, 708, 'VS', { size: 52, weight: 800, color: C.gold }) +
    text(TX, 1120, 'ХТО', { size: 110, weight: 800 }) +
    text(TX, 1235, 'ПЕРЕМОЖЕ?', { size: 110, weight: 800 }) +
    text(TX, 1335, when, { size: 40, weight: 700, color: C.gold });

  const rows = [
    ['Очок за гру', statsA.pointsPerGame, statsB.pointsPerGame, 1],
    ['Забиває за гру', statsA.scoredPerGame, statsB.scoredPerGame, 1],
    ['Пропускає за гру', statsA.concededPerGame, statsB.concededPerGame, -1],
  ];
  const second =
    title('ХТО У ФОРМІ?') +
    heads(530, 170) +
    text(LX, 750, placeLabel(posA), { size: 26, weight: 700, color: C.muted }) +
    text(RX, 750, placeLabel(posB), { size: 26, weight: 700, color: C.muted }) +
    text(TX, 830, 'ОСТАННІ 5 МАТЧІВ', { size: 28, weight: 800, color: C.muted, spacing: 2 }) +
    formRow(LX - (statsA.form.length * 52 - 8) / 2, 890, statsA.form, 'start') +
    formRow(RX - (statsB.form.length * 52 - 8) / 2, 890, statsB.form, 'start') +
    rows.map(([label, x, y, better], i) => {
      const top = 960 + i * 145;
      const diff = (Number(x.toFixed(1)) - Number(y.toFixed(1))) * better;
      return (
        `<rect x="70" y="${top}" width="860" height="120" rx="24" fill="${C.panel}"/>` +
        text(190, top + 79, x.toFixed(1), { size: 56, weight: 800, color: diff > 0 ? C.gold : C.white }) +
        text(TX, top + 71, label, { size: 34, weight: 700, color: C.muted }) +
        text(810, top + 79, y.toFixed(1), { size: 56, weight: 800, color: diff < 0 ? C.teal : C.white })
      );
    }).join('');

  const bar = (y, label, pct, color) =>
    text(90, y, label, { size: 42, weight: 800, anchor: 'start', maxWidth: 600 }) +
    text(910, y, `${pct}%`, { size: 64, weight: 800, color, anchor: 'end' }) +
    `<rect x="90" y="${y + 28}" width="820" height="34" rx="17" fill="#fff" opacity="0.1"/>` +
    `<rect x="90" y="${y + 28}" width="${Math.max(34, (820 * pct) / 100)}" height="34" rx="17" fill="${color}"/>`;
  const third =
    title('ШАНСИ НА ПЕРЕМОГУ') +
    bar(510, teamName(teamA), p.winA, C.gold) +
    bar(690, 'Нічия', p.draw, C.gray) +
    bar(870, teamName(teamB), p.winB, C.teal) +
    text(TX, 1060, 'НАЙІМОВІРНІШИЙ РАХУНОК', { size: 32, weight: 800, color: C.muted, spacing: 2 }) +
    text(TX, 1230, p.likelyScore, { size: 170, weight: 800 }) +
    text(TX, 1320, 'Розрахунок за останніми 10 матчами', { size: 26, weight: 500, color: C.muted }) +
    text(TX, 1360, 'Не порада для ставок', { size: 26, weight: 500, color: C.muted });

  const fourth =
    title('ЯКИЙ ТВІЙ РАХУНОК?') +
    crest(LX, 590, 200, a, teamA) + crest(RX, 590, 200, b, teamB) +
    text(TX, 615, '? : ?', { size: 76, weight: 800 }) +
    text(TX, 840, 'Пиши в коментарях', { size: 60, weight: 800 }) +
    `<rect x="70" y="940" width="860" height="400" rx="36" fill="${C.gold}"/>` +
    text(TX, 1030, 'Вгадуй рахунки', { size: 50, weight: 800, color: '#0b3d24' }) +
    text(TX, 1095, 'й змагайся з друзями', { size: 50, weight: 800, color: '#0b3d24' }) +
    text(TX, 1185, 'Telegram-канал', { size: 34, weight: 700, color: '#0b3d24' }) +
    text(TX, 1275, `@${channel}`, { size: 66, weight: 800, color: '#0b3d24' });

  return Promise.all([first, second, third, fourth].map((body, i, all) => toPng(slide(i, all.length, body))));
}

const slideTitle = (value, y = 340, size = 64) => text(TX, y, value, { size, weight: 800, color: C.gold, spacing: 2 });
const toSlides = (bodies) => Promise.all(bodies.map((body, i) => toPng(slide(i, bodies.length, body))));

// Останній слайд кожної каруселі: питання + золота плашка з каналом
const callToAction = (title, question, lines, channel) =>
  slideTitle(title, 340, Math.min(64, Math.floor(860 / (title.length * 0.74)))) +
  text(TX, 620, question[0], { size: 74, weight: 800 }) +
  text(TX, 715, question[1] || '', { size: 74, weight: 800 }) +
  text(TX, 840, 'Пиши в коментарях', { size: 48, weight: 700, color: C.muted }) +
  `<rect x="70" y="940" width="860" height="400" rx="36" fill="${C.gold}"/>` +
  text(TX, 1030, lines[0], { size: 50, weight: 800, color: '#0b3d24' }) +
  text(TX, 1095, lines[1], { size: 50, weight: 800, color: '#0b3d24' }) +
  text(TX, 1185, 'Telegram-канал', { size: 34, weight: 700, color: '#0b3d24' }) +
  text(TX, 1275, `@${channel}`, { size: 66, weight: 800, color: '#0b3d24' });

// Результати вчора: головний матч великим → решта списком → питання
export async function renderTikTokResults({ main, others, league, dateLabel, channel }) {
  const crests = new Map(await Promise.all([main, ...others].flatMap((m) => [m.homeTeam, m.awayTeam]).map(async (t) => [t.id, await loadCrest(t.crest)])));
  const score = (m, sep = ':') => `${m.score.fullTime.home}${sep}${m.score.fullTime.away}`;
  const head = (x, team) => crest(x, 660, 290, crests.get(team.id), team) + bigName(x, 905, team, 400, 46);
  const first =
    slideTitle('РЕЗУЛЬТАТ ДНЯ') +
    text(TX, 410, league, { size: 34, weight: 700, color: C.muted, maxWidth: 800 }) +
    head(270, main.homeTeam) + head(730, main.awayTeam) +
    text(TX, 1190, score(main), { size: 230, weight: 800 }) +
    text(TX, 1320, dateLabel, { size: 40, weight: 700, color: C.gold });
  const rows = others.map((m, i) => {
    const y = 420 + i * 138;
    const side = (x, nameX, anchor, team, won) =>
      crest(x, y + 59, 66, crests.get(team.id), team) +
      text(nameX, y + 71, teamName(team), {
        size: Math.min(32, Math.floor(235 / (teamName(team).length * 0.66))), weight: won ? 800 : 700, color: won ? C.white : C.muted, anchor,
      });
    const { home, away } = m.score.fullTime;
    return (
      `<rect x="50" y="${y}" width="900" height="118" rx="24" fill="${C.panel}"/>` +
      side(108, 160, 'start', m.homeTeam, home >= away) + side(892, 840, 'end', m.awayTeam, away >= home) +
      text(TX, y + 78, score(m), { size: 52, weight: 800, color: C.gold })
    );
  }).join('');
  return toSlides([
    first,
    ...(others.length ? [slideTitle('ІНШІ РЕЗУЛЬТАТИ') + rows] : []),
    callToAction('ТВОЯ ДУМКА', ['Який результат', 'здивував?'], ['Усі результати', 'щовечора'], channel),
  ]);
}

// Вікторина: розмита емблема → відповідь
export async function renderTikTokQuiz({ teams, channel }) {
  const crests = await Promise.all(teams.map((t) => loadCrest(t.crest)));
  if (crests.some((c) => !c)) throw new Error('не завантажилась емблема для вікторини');
  // Емблема на світлому колі: так видно і темні логотипи
  const badgeSvg = (uri, size, blur) =>
    `<circle cx="${TX}" cy="780" r="330" fill="#eef5f0"/>` +
    (blur ? `<defs><filter id="blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${blur}"/></filter></defs>` : '') +
    `<g${blur ? ' filter="url(#blur)"' : ''}><image href="${uri}" x="${TX - size / 2}" y="${780 - size / 2}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet"/></g>`;
  const levels = ['ЛЕГКО', 'СКЛАДНІШЕ', 'ДЛЯ ЗНАВЦІВ'];
  const intro =
    slideTitle('ВІКТОРИНА') +
    `<circle cx="${TX}" cy="680" r="220" fill="${C.panel}" stroke="${C.gold}" stroke-width="8"/>` +
    text(TX, 790, '?', { size: 310, weight: 800, color: C.gold }) +
    text(TX, 1060, 'ВГАДАЙ КЛУБ', { size: 100, weight: 800 }) +
    text(TX, 1150, 'за розмитою емблемою', { size: 50, weight: 700 }) +
    text(TX, 1290, `${teams.length} емблеми · гортай далі`, { size: 38, weight: 700, color: C.gold });
  const rounds = teams.flatMap((team, i) => [
    slideTitle(`${i + 1} З ${teams.length}`) + text(TX, 405, levels[i] || '', { size: 34, weight: 800, color: C.muted, spacing: 2 }) +
      badgeSvg(crests[i], 430, 20 + i * 9) + text(TX, 1240, 'ЩО ЦЕ ЗА КЛУБ?', { size: 72, weight: 800 }) +
      text(TX, 1330, 'відповідь — на наступному слайді', { size: 34, weight: 700, color: C.gold }),
    slideTitle('ВІДПОВІДЬ') + badgeSvg(crests[i], 430, 0) + bigName(TX, 1250, team, 840, 100),
  ]);
  return toSlides([intro, ...rounds, callToAction('ТВІЙ РЕЗУЛЬТАТ', ['Скільки', `з ${teams.length} вгадав?`], ['Футбол щодня:', 'новини й прогнози'], channel)]);
}

// Топ-5 бомбардирів: №1 відкриваємо окремим слайдом
export async function renderTikTokScorers({ scorers, league, dateLabel, channel }) {
  const crests = await Promise.all(scorers.map((s) => loadCrest(s.team.crest)));
  const surname = (s, width, size) => Math.min(size, Math.floor(width / (s.length * 0.64)));
  const list = scorers.map((s, i) => {
    const y = 420 + i * 170;
    const hidden = i === 0;
    const label = hidden ? '? ? ?' : s.player.name;
    return (
      `<rect x="50" y="${y}" width="900" height="148" rx="28" fill="${C.panel}"${hidden ? ` stroke="${C.gold}" stroke-width="4"` : ''}/>` +
      text(105, y + 92, String(i + 1), { size: 54, weight: 800, color: C.gold }) +
      (hidden ? '' : crest(205, y + 74, 86, crests[i], s.team)) +
      text(hidden ? 170 : 280, y + (hidden ? 92 : 66), label, { size: surname(label, 480, 42), weight: 800, anchor: 'start' }) +
      (hidden ? '' : text(280, y + 112, teamName(s.team), { size: 28, weight: 700, color: C.muted, anchor: 'start' })) +
      text(870, y + 94, hidden ? '?' : String(s.goals), { size: 64, weight: 800, color: C.gold })
    );
  }).join('');
  const top = scorers[0];
  const stats = [['голів', top.goals], ['матчів', top.playedMatches]].filter(([, v]) => v != null);
  return toSlides([
    slideTitle('ТОП-5') + text(TX, 410, league, { size: 38, weight: 700, color: C.muted, maxWidth: 800 }) +
      `<circle cx="${TX}" cy="700" r="210" fill="${C.panel}" stroke="${C.gold}" stroke-width="8"/>` +
      text(TX, 780, '№1', { size: 210, weight: 800, color: C.gold }) +
      text(TX, 1100, 'ХТО НАЙКРАЩИЙ', { size: 88, weight: 800 }) + text(TX, 1205, 'БОМБАРДИР?', { size: 88, weight: 800 }) +
      text(TX, 1325, dateLabel, { size: 38, weight: 700, color: C.gold }),
    slideTitle('ХТО ПЕРШИЙ?') + list + text(TX, 1320, 'За рівної кількості голів — за асистами', { size: 26, weight: 500, color: C.muted }),
    slideTitle('НОМЕР ОДИН') + crest(TX, 640, 330, crests[0], top.team) +
      text(TX, 975, top.player.name, { size: surname(top.player.name, 860, 88), weight: 800 }) +
      text(TX, 1045, teamName(top.team), { size: 42, weight: 700, color: C.muted }) +
      stats.map(([label, value], i) => {
        const x = stats.length === 1 ? TX : 285 + i * 430;
        return `<rect x="${x - 195}" y="1110" width="390" height="250" rx="32" fill="${C.panel}"/>` +
          text(x, 1260, String(value), { size: 130, weight: 800, color: i ? C.white : C.gold }) +
          text(x, 1325, label, { size: 36, weight: 700, color: C.muted });
      }).join(''),
    callToAction('ТВІЙ ПРОГНОЗ', ['Хто буде першим', 'у кінці сезону?'], ['Голи й таблиці', 'щодня'], channel),
  ]);
}

// Кадр відео: той самий SVG, але без стиснення в PNG — одразу пікселі RGBA
async function toPixels(svg) {
  await init();
  return new Resvg(svg, { font: { fontBuffers, defaultFontFamily: 'Montserrat', loadSystemFonts: false } }).render().pixels;
}

// Деталі для tiktokVideo.js — щоб відео виглядали так само, як слайди
export const tiktokKit = { C, FORM, TW, TH, TX, text, crest, loadCrest, teamName, bigName, placeLabel, slideTitle, slide, callToAction, toPixels };
