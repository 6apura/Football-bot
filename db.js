// Проста "база даних" у JSON-файлі: data/db.json.
// Для невеликого бота цього досить; при тисячах користувачів варто перейти на SQLite.
//
// Що зберігаємо:
//   favorites:   { "<chatId>": [teamId, ...] }            — улюблені команди
//   predictions: { "<matchId>": { "<chatId>:<userId>": {...} } } — прогнози гри "Вгадай рахунок"
//   points:      { "<chatId>": { "<userId>": {name, points, exact, outcome, played} } }
//   notified:    { "<matchId>": { chats, score, final, time } } — що вже надіслали
//   settings:    { "<chatId>": { tz, remind, lineups, goals, final } } — налаштування чату
//   channels:    { "<channelId>": { title, addedBy, addedAt } } — канали з автопостами
//   news:        { morningDay, newsSlot, results, tables, seenNews, ... } — що вже опублікували в каналах
//   users:       { "<chatId>": { first, last, n } } — коли чат уперше/востаннє писав боту (без імен)
//   usage:       { "<дія>": кількість } — які команди й кнопки популярні
//   owner:       id власника бота (для /stats і сповіщень про помилки)
//   weekly:      { "<chatId>": { weeks: { "<понеділок>": { "<userId>": {...} } }, sent } } — прогнозист тижня
//   donations:   [{ userId, stars, time, charge }] — донати зірками ⭐

import fs from 'fs';
import path from 'path';

// На хостингу дані лежать на окремому диску: його шлях задаємо змінною DATA_DIR
export const DATA_DIR = process.env.DATA_DIR || path.join(import.meta.dirname, 'data');
const FILE = path.join(DATA_DIR, 'db.json');

const EMPTY = { favorites: {}, predictions: {}, points: {}, notified: {}, settings: {}, channels: {}, news: {}, users: {}, usage: {}, owner: null, weekly: {}, donations: [], meta: {} };

function load() {
  try {
    return { ...EMPTY, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
  } catch {
    return structuredClone(EMPTY);
  }
}

const db = load();

// Записуємо спершу в тимчасовий файл, потім перейменовуємо —
// так файл не зіпсується, якщо бот вимкнуть посеред запису
export function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
}

// ---------- Улюблені команди ----------

export const MAX_FAVORITES = 5;

export function getFavorites(chatId) {
  return db.favorites[chatId] || [];
}

// Повертає true, якщо команду додано, false — якщо прибрано
export function toggleFavorite(chatId, teamId) {
  const list = getFavorites(chatId);
  if (list.includes(teamId)) {
    db.favorites[chatId] = list.filter((id) => id !== teamId);
  } else {
    if (list.length >= MAX_FAVORITES) throw new Error(`Можна стежити максимум за ${MAX_FAVORITES} командами`);
    db.favorites[chatId] = [...list, teamId];
  }
  save();
  return db.favorites[chatId].includes(teamId);
}

// Хто стежить за командою: [chatId, ...]
export function followersOf(teamId) {
  return Object.entries(db.favorites)
    .filter(([, teams]) => teams.includes(teamId))
    .map(([chatId]) => Number(chatId));
}

export function allFavoriteTeamIds() {
  return new Set(Object.values(db.favorites).flat());
}

// ---------- Налаштування чату ----------

export const DEFAULT_SETTINGS = {
  tz: 'Europe/Prague', // часовий пояс
  remind: 60, // за скільки хвилин нагадувати про матч (0 — не нагадувати)
  lineups: true, // надсилати склади
  goals: true, // надсилати голи
  final: true, // надсилати фінальний рахунок
  digest: 9, // о котрій годині надсилати ранковий дайджест (0 — не надсилати)
  predictRemind: true, // за 2 год до матчу улюбленої команди — нагадати про прогноз
};

export function getSettings(chatId) {
  return { ...DEFAULT_SETTINGS, ...db.settings[chatId] };
}

// Чати, які користуються ботом (мають улюблені команди або змінювали налаштування)
export function knownChats() {
  return [...new Set([...Object.keys(db.favorites), ...Object.keys(db.settings)])].map(Number);
}

export function updateSettings(chatId, patch) {
  db.settings[chatId] = { ...db.settings[chatId], ...patch };
  save();
  return getSettings(chatId);
}

// ---------- Що вже надіслали (щоб не дублювати після перезапуску) ----------

export function getNotified(matchId) {
  if (!db.notified[matchId]) db.notified[matchId] = { time: Date.now() };
  return db.notified[matchId];
}

// Прибираємо записи старші за 3 дні
export function pruneNotified() {
  const limit = Date.now() - 3 * 24 * 60 * 60 * 1000;
  for (const [id, n] of Object.entries(db.notified)) {
    if (n.time < limit) delete db.notified[id];
  }
}

// ---------- Прогнози ----------

export function setPrediction(matchId, chatId, user, home, away) {
  db.predictions[matchId] ??= {};
  db.predictions[matchId][`${chatId}:${user.id}`] = {
    chatId,
    userId: user.id,
    name: user.first_name || user.username || 'Гравець',
    home,
    away,
    time: Date.now(),
  };
  save();
}

export function getPrediction(matchId, chatId, userId) {
  return db.predictions[matchId]?.[`${chatId}:${userId}`] || null;
}

export function predictionsFor(matchId) {
  return Object.values(db.predictions[matchId] || {});
}

// Що думають прогнозисти бота: частки П1/Х/П2 у відсотках і найпопулярніший рахунок
export function predictionSplit(matchId) {
  const all = predictionsFor(matchId);
  if (!all.length) return { total: 0 };
  const count = { home: 0, draw: 0, away: 0 };
  const scores = new Map();
  for (const p of all) {
    count[p.home > p.away ? 'home' : p.home === p.away ? 'draw' : 'away']++;
    const score = `${p.home}:${p.away}`;
    scores.set(score, (scores.get(score) || 0) + 1);
  }
  const pct = (n) => Math.round((n / all.length) * 100);
  const home = pct(count.home);
  const draw = pct(count.draw);
  return {
    total: all.length,
    home,
    draw,
    away: 100 - home - draw,
    topScore: [...scores].sort((a, b) => b[1] - a[1])[0][0],
  };
}

export function hasPredictions(matchId) {
  return Boolean(db.predictions[matchId]);
}

export function pendingPredictionMatchIds() {
  return Object.keys(db.predictions).map(Number);
}

// Нараховує очки і прибирає прогнози на завершений матч
export function settlePredictions(matchId, scoreFn) {
  const results = [];
  for (const p of predictionsFor(matchId)) {
    const points = scoreFn(p);
    db.points[p.chatId] ??= {};
    const row = (db.points[p.chatId][p.userId] ??= { name: p.name, points: 0, exact: 0, outcome: 0, played: 0 });
    row.name = p.name;
    row.points += points;
    row.played += 1;
    if (points === 3) row.exact += 1;
    if (points === 1) row.outcome += 1;
    // Окремо — очки за цей тиждень (для «Прогнозиста тижня» в групах)
    const week = ((db.weekly[p.chatId] ??= { weeks: {}, sent: null }).weeks[weekOf()] ??= {});
    const w = (week[p.userId] ??= { name: p.name, points: 0, exact: 0, outcome: 0, played: 0 });
    w.name = p.name;
    w.points += points;
    w.played += 1;
    if (points === 3) w.exact += 1;
    if (points === 1) w.outcome += 1;
    results.push({ ...p, points });
  }
  delete db.predictions[matchId];
  save();
  return results;
}

// Тиждень — дата його понеділка (UTC): "2026-12-07"
export function weekOf(time = Date.now()) {
  const d = new Date(time);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const byPoints = (a, b) => b.points - a.points || b.exact - a.exact || a.played - b.played;

// Чати, де минулого тижня грали в прогнози, а підсумок ще не надіслали: [[chatId, рядки]]
export function weeklyDue(week) {
  return Object.entries(db.weekly)
    .filter(([, w]) => w.sent !== week && w.weeks[week] && Object.keys(w.weeks[week]).length)
    .map(([chatId, w]) => [Number(chatId), Object.values(w.weeks[week]).sort(byPoints)]);
}

export function markWeeklySent(chatId, week) {
  const w = db.weekly[chatId];
  if (!w) return;
  w.sent = week;
  // Старші за 5 тижнів — прибираємо
  for (const key of Object.keys(w.weeks)) if (key < weekOf(Date.now() - 35 * 24 * 3600 * 1000)) delete w.weeks[key];
  save();
}

// ---------- 📱 Профіль для Mini App ----------

// Очки прогнозів у всіх чатах разом, цього тижня, відкриті прогнози та улюблені команди
export function userProfile(userId) {
  const total = { points: 0, exact: 0, outcome: 0, played: 0 };
  const chats = [];
  for (const [chatId, rows] of Object.entries(db.points)) {
    const row = rows[userId];
    if (!row) continue;
    for (const key of Object.keys(total)) total[key] += row[key];
    const place = Object.values(rows).sort(byPoints).indexOf(row) + 1;
    chats.push({ group: Number(chatId) < 0, points: row.points, place, players: Object.keys(rows).length });
  }
  let week = 0;
  for (const w of Object.values(db.weekly)) week += w.weeks[weekOf()]?.[userId]?.points || 0;
  const open = Object.values(db.predictions).flatMap((byUser) => Object.values(byUser)).filter((p) => p.userId === userId).length;
  return { ...total, week, open, chats, favorites: db.favorites[userId] || [] };
}

// ---------- ⭐ Донати ----------

export function addDonation(userId, stars, charge) {
  db.donations.push({ userId, stars, charge, time: Date.now() });
  save();
  return db.donations.reduce((s, d) => s + d.stars, 0); // усього зірок
}

export function donationsTotal() {
  return { count: db.donations.length, stars: db.donations.reduce((s, d) => s + d.stars, 0) };
}

export function leaderboard(chatId) {
  return Object.values(db.points[chatId] || {}).sort(
    (a, b) => b.points - a.points || b.exact - a.exact || a.played - b.played
  );
}

// ---------- 📣 Канали з автопостами ----------

export const MAX_CHANNELS = 3;

export function getChannels() {
  return Object.entries(db.channels).map(([id, c]) => ({ id: Number(id), ...c }));
}

export function addChannel(id, info) {
  db.channels[id] = { ...db.channels[id], ...info };
  save();
}

export function removeChannel(id) {
  if (!db.channels[id]) return false;
  delete db.channels[id];
  save();
  return true;
}

// Стан автопостів (один на всі канали — пости однакові). Змінюємо на місці, потім save()
export function newsState() {
  return db.news;
}

// ---------- 📈 Статистика і власник ----------

// Часті дрібні зміни зберігаємо не одразу, а раз на 30 с
let saveTimer = null;
function saveSoon() {
  saveTimer ??= setTimeout(() => {
    saveTimer = null;
    save();
  }, 30 * 1000);
  saveTimer.unref?.();
}

export function trackChat(chatId, action) {
  const now = Date.now();
  const u = (db.users[chatId] ??= { first: now, last: now, n: 0 });
  u.last = now;
  u.n++;
  if (action) db.usage[action] = (db.usage[action] || 0) + 1;
  saveSoon();
}

export function statsData() {
  return { users: db.users, usage: db.usage, favorites: db.favorites, points: db.points, predictions: db.predictions, news: db.news, weekly: db.weekly, donations: db.donations };
}

export function getOwner() {
  return Number(process.env.OWNER_ID) || db.owner || null;
}

export function setOwnerIfMissing(userId) {
  if (db.owner || !userId) return;
  db.owner = userId;
  save();
}

// ---------- Дрібні службові позначки (коли була резервна копія тощо) ----------

export const getMeta = (key) => db.meta[key];
export function setMeta(key, value) {
  db.meta[key] = value;
  save();
}

// ---------- ♻️ Відновлення з резервної копії (/restore) ----------

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Перевіряє, що це справді наш db.json, і коротко описує, що в ньому. Інакше — помилка
export function backupSummary(data) {
  if (!isObject(data)) throw new Error('це не резервна копія бота');
  const keys = ['favorites', 'predictions', 'points', 'settings', 'users'];
  if (!keys.some((k) => k in data)) throw new Error('у файлі немає даних бота (улюблених, прогнозів, налаштувань)');
  for (const k of Object.keys(EMPTY)) {
    if (!(k in data) || data[k] === null) continue;
    const ok = Array.isArray(EMPTY[k]) ? Array.isArray(data[k]) : isObject(EMPTY[k]) ? isObject(data[k]) : true;
    if (!ok) throw new Error(`пошкоджене поле «${k}»`);
  }
  const count = (v) => Object.keys(v || {}).length;
  return {
    chats: count(data.users),
    favorites: count(data.favorites),
    predictors: Object.values(data.points || {}).reduce((n, chat) => n + count(chat), 0),
    open: count(data.predictions),
    channels: count(data.channels),
    donations: (data.donations || []).length,
  };
}

// Замінює всі дані в пам'яті й на диску — без перезапуску бота
export function replaceDb(data) {
  backupSummary(data);
  for (const key of Object.keys(db)) delete db[key];
  Object.assign(db, structuredClone(EMPTY), data);
  save();
}
