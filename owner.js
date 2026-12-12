// 👑 Для власника бота: сповіщення про помилки в Telegram і статистика /stats.
//
// Власник — OWNER_ID зі змінних середовища, інакше той, хто першим підключив канал.
// Помилки: перехоплюємо console.error, групуємо однакові і надсилаємо пачкою
// не частіше ніж раз на хвилину; та сама помилка — не частіше ніж раз на годину.

import fs from 'fs';
import path from 'path';
import { InputFile } from 'grammy';
import { getOwner, setOwnerIfMissing, getChannels, statsData, knownChats, donationsTotal, getMeta, setMeta, weekOf, DATA_DIR } from './db.js';
import { getAllTeams } from './football.js';
import { budgetLeft } from './lineups.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const startedAt = Date.now();
const ADS_MIN = 1000; // поріг Telegram для доходу від реклами в каналі

// Звичайні речі, через які турбувати не варто
const IGNORE = [
  /bot was blocked|user is deactivated|chat not found|message is not modified|query is too old|message to edit not found/i,
  /Не вдалося надіслати в/i,
  /TheSportsDB/i, // має свій ліміт і чекає сам
];

const escape = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function ownerId() {
  const owner = getOwner();
  if (owner) return owner;
  const first = getChannels().find((c) => c.addedBy)?.addedBy;
  if (first) setOwnerIfMissing(first);
  return first || null;
}

export const isOwner = (userId) => Boolean(userId) && userId === ownerId();

// ---------- ⚠️ Помилки ----------

// Разовий збій зв'язку минає сам за хвилину — власника турбуємо, лише якщо та сама помилка
// повторилась тричі за 10 хвилин. Решта помилок — одразу
const NETWORK = /aborted due to timeout|fetch failed|terminated|ECONNRESET|ETIMEDOUT|EAI_AGAIN|Помилка API: 5\d\d/;
export function worthAlert(text, key, hits, now = Date.now()) {
  if (!NETWORK.test(text)) return true;
  const recent = [...(hits.get(key) || []).filter((t) => now - t < 10 * MINUTE), now];
  hits.set(key, recent);
  return recent.length >= 3;
}

export function startAlerts(bot) {
  const original = console.error.bind(console);
  const pending = new Map(); // ключ → { text, count }
  const lastSent = new Map(); // ключ → коли надсилали
  const networkHits = new Map(); // ключ → коли траплялися збої зв'язку

  console.error = (...args) => {
    original(...args);
    try {
      const text = args
        .map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a)))
        .join(' ')
        .slice(0, 400);
      if (IGNORE.some((re) => re.test(text))) return;
      const key = text.replace(/\d+/g, '#').slice(0, 80); // «не вдалося для 123» і «для 456» — одна помилка
      if (!worthAlert(text, key, networkHits)) return;
      const item = pending.get(key) || { text, count: 0 };
      item.count++;
      pending.set(key, item);
    } catch {
      // помилка в обробнику помилок не повинна нічого ламати
    }
  };

  async function flush() {
    const owner = ownerId();
    if (!owner || !pending.size) return;
    const now = Date.now();
    const lines = [];
    for (const [key, { text, count }] of pending) {
      if (now - (lastSent.get(key) || 0) < HOUR) continue;
      lastSent.set(key, now);
      lines.push(`• ${escape(text.split('\n')[0].slice(0, 200))}${count > 1 ? ` <i>(×${count})</i>` : ''}`);
    }
    pending.clear();
    if (!lines.length) return;
    try {
      await bot.api.sendMessage(owner, `⚠️ <b>Помилки бота</b>\n\n${lines.slice(0, 10).join('\n')}`, { parse_mode: 'HTML' });
    } catch (error) {
      original('Не вдалося надіслати сповіщення власнику:', error.description || error.message);
    }
  }

  // Ліміт API-Football закінчується — попереджаємо раз на день
  // День попередження зберігаємо на диску — інакше кожен деплой повторює його
  function checkBudget() {
    const day = new Date().toISOString().slice(0, 10);
    if (process.env.API_FOOTBALL_KEY && budgetLeft() < 10 && getMeta('budgetWarnedDay') !== day) {
      setMeta('budgetWarnedDay', day);
      console.error(`Запитів до API-Football лишилось ${budgetLeft()} зі 100 — до кінця доби (UTC) склади й автори голів недоступні`);
    }
  }

  setInterval(() => {
    checkBudget();
    flush();
  }, MINUTE).unref();
}

// Повідомлення власнику про запуск (після кожного деплою)
export async function notifyStarted(bot) {
  const owner = ownerId();
  if (!owner) return;
  const commit = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7);
  const message = process.env.RAILWAY_GIT_COMMIT_MESSAGE?.split('\n')[0];
  await bot.api
    .sendMessage(owner, `✅ <b>Бот запущено</b>${commit ? ` · <code>${commit}</code>` : ''}${message ? `\n${escape(message)}` : ''}`, {
      parse_mode: 'HTML',
      disable_notification: true,
    })
    .catch(() => {});
}

// ---------- 📈 /stats ----------

function uptime(ms) {
  const h = Math.floor(ms / HOUR);
  const d = Math.floor(h / 24);
  return d ? `${d} д ${h % 24} год` : `${h} год ${Math.floor((ms % HOUR) / MINUTE)} хв`;
}

export async function statsText(bot) {
  const { users, usage, favorites, points, predictions, news } = statsData();
  const now = Date.now();
  const entries = Object.entries(users);
  const people = entries.filter(([id]) => Number(id) > 0);
  const groups = entries.filter(([id]) => Number(id) < 0);
  const active = (ms) => people.filter(([, u]) => now - u.last < ms).length;
  const fresh = people.filter(([, u]) => now - u.first < 7 * DAY).length;

  const favChats = Object.values(favorites).filter((l) => l.length).length;
  const players = new Set(Object.values(points).flatMap((chat) => Object.keys(chat))).size;
  const openPredictions = Object.values(predictions).reduce((s, p) => s + Object.keys(p).length, 0);

  const channelLines = await Promise.all(
    getChannels().map(async (c) => {
      const count = await bot.api.getChatMemberCount(c.id).catch(() => null);
      // Дохід від реклами Telegram вмикає в каналах з 1000+ підписників (Статистика → Монетизація)
      const ads = count === null ? '' : count >= ADS_MIN ? ' · 💰 можна вмикати монетизацію' : ` · 💰 до реклами ще ${ADS_MIN - count}`;
      return `   «${escape(c.title)}» — ${count ?? '?'} підписн.${ads}`;
    })
  );

  const top = Object.entries(usage)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([action, n]) => `   ${escape(action)} — ${n}`);

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
  const counted = (day, n) => (news[day] === today ? n || 0 : 0);
  const mb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  const commit = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7);

  return (
    `📈 <b>Статистика бота</b>\n\n` +
    `👥 <b>Люди:</b> ${people.length} (з них нових за тиждень: ${fresh})\n` +
    `   активні за добу: ${active(DAY)} · за тиждень: ${active(7 * DAY)}\n` +
    `💬 <b>Групи:</b> ${groups.length}\n` +
    `📮 Чатів, що колись налаштовували бота: ${knownChats().length}\n` +
    `⭐ Чатів з улюбленими командами: ${favChats}\n` +
    `🎯 Прогнозистів: ${players} · відкритих прогнозів: ${openPredictions}\n\n` +
    `📣 <b>Канали:</b>\n${channelLines.join('\n') || '   немає'}\n` +
    `   сьогодні: 🔥 ${counted('hotDay', news.hotCount)}/5 · ⚽ ${counted('goalDay', news.goalCount)}/15 · 🏁 ${counted('bigDay', news.bigCount)}/6 · 🗳 ${counted('pollDay', news.pollCount)}/6\n\n` +
    (donationsTotal().count ? `⭐ <b>Донати:</b> ${donationsTotal().count} · ${donationsTotal().stars} зірок\n\n` : '') +
    (top.length ? `🔝 <b>Найпопулярніше:</b>\n${top.join('\n')}\n\n` : '') +
    `🔌 API-Football: лишилось ${budgetLeft()}/100 на сьогодні\n` +
    `⏱ Працює: ${uptime(now - startedAt)} · 💾 ${mb} МБ` +
    (commit ? ` · <code>${commit}</code>` : '')
  );
}

// ---------- 💾 Резервна копія ----------
// Щодня о 04:00 (за Прагою) надсилаємо власнику data/db.json: прогнози, налаштування, канали.
// Якщо з диском на хостингу щось станеться — дані не пропадуть

const BACKUP_HOUR = 4;
const BACKUP_TZ = process.env.CHANNEL_TZ || 'Europe/Prague';

export async function sendBackup(bot, chatId = ownerId()) {
  if (!chatId) return false;
  const file = path.join(DATA_DIR, 'db.json');
  if (!fs.existsSync(file)) return false;
  const bytes = fs.readFileSync(file);
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: BACKUP_TZ });
  const s = statsData();
  await bot.api.sendDocument(chatId, new InputFile(bytes, `db-${day}.json`), {
    caption:
      `💾 <b>Резервна копія</b> · ${day}\n` +
      `${(bytes.length / 1024).toFixed(0)} КБ · чатів ${Object.keys(s.users).length} · ` +
      `прогнозистів ${Object.values(s.points).reduce((n, chat) => n + Object.keys(chat).length, 0)}`,
    parse_mode: 'HTML',
    disable_notification: true,
  });
  return true;
}

export function startBackup(bot) {
  setInterval(async () => {
    const now = new Date();
    const hour = Number(now.toLocaleString('en-GB', { timeZone: BACKUP_TZ, hour: '2-digit', hour12: false })) % 24;
    const day = now.toLocaleDateString('sv-SE', { timeZone: BACKUP_TZ });
    if (hour !== BACKUP_HOUR || getMeta('backupDay') === day) return;
    setMeta('backupDay', day);
    try {
      await sendBackup(bot);
    } catch (error) {
      console.error('Резервна копія не надіслалась:', error.description || error.message);
    }
  }, 10 * MINUTE).unref();
}

// ---------- 📊 Тижневий звіт власнику ----------
// Щонеділі о 20:00 (за Прагою): люди, канали, прогнози, популярні команди й дії — і як змінилось
// за тиждень. Попередній звіт («знімок») зберігаємо, щоб показати різницю

const REPORT = { day: 0, hour: 20 }; // неділя, 20:00
const REPORT_TZ = process.env.CHANNEL_TZ || 'Europe/Prague';

const sumWeek = (weekly, week) => {
  const total = { played: 0, exact: 0, outcome: 0, points: 0, players: new Set() };
  for (const w of Object.values(weekly || {})) {
    for (const [userId, row] of Object.entries(w.weeks?.[week] || {})) {
      total.played += row.played || 0;
      total.exact += row.exact || 0;
      total.outcome += row.outcome || 0;
      total.players.add(userId);
    }
  }
  return total;
};

// «48 (↑8)», «48 (↓3)», «48 (=)»; без попереднього значення — просто число
export function trend(now, before) {
  if (before === undefined || before === null) return String(now);
  const diff = now - before;
  return `${now} (${diff > 0 ? `↑${diff}` : diff < 0 ? `↓${-diff}` : '='})`;
}

// Чиста функція: дані бота → текст звіту і новий знімок для наступного тижня
export function buildWeeklyReport(data, { now = Date.now(), prev = null, channels = [], teamName = (id) => `#${id}` } = {}) {
  const people = Object.entries(data.users || {}).filter(([id]) => Number(id) > 0).map(([, u]) => u);
  const groups = Object.keys(data.users || {}).filter((id) => Number(id) < 0).length;
  const fresh = people.filter((u) => now - u.first < 7 * DAY).length;
  const freshBefore = people.filter((u) => now - u.first >= 7 * DAY && now - u.first < 14 * DAY).length;
  const active = people.filter((u) => now - u.last < 7 * DAY).length;

  const thisWeek = sumWeek(data.weekly, weekOf(now));
  const lastWeek = sumWeek(data.weekly, weekOf(now - 7 * DAY));
  const donations = (data.donations || []).filter((d) => now - d.time < 7 * DAY);

  const followers = new Map();
  for (const ids of Object.values(data.favorites || {})) for (const id of ids) followers.set(id, (followers.get(id) || 0) + 1);
  const topTeams = [...followers].sort((a, b) => b[1] - a[1]).slice(0, 5);

  const usage = data.usage || {};
  const actions = prev?.usage
    ? Object.entries(usage).map(([a, n]) => [a, n - (prev.usage[a] || 0)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 6)
    : [];

  const monday = new Date(weekOf(now) + 'T12:00:00Z');
  const sunday = new Date(monday.getTime() + 6 * DAY);
  const day = (d) => d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', timeZone: 'UTC' });

  const lines = [
    `📊 <b>Тижневий звіт</b> · ${day(monday)} — ${day(sunday)}`,
    '',
    `👥 <b>Люди:</b> ${trend(people.length, prev?.people)}`,
    `   нових: ${fresh} (минулого тижня ${freshBefore}) · активних: ${trend(active, prev?.active)}`,
    `💬 <b>Групи:</b> ${trend(groups, prev?.groups)}`,
  ];
  for (const c of channels) {
    lines.push(`📣 <b>«${escape(c.title)}»:</b> ${c.count === null ? '?' : trend(c.count, prev?.channels?.[c.id])} підписн.`);
  }
  lines.push(
    `🎯 <b>Прогнози:</b> зіграно ${thisWeek.played} (минулого тижня ${lastWeek.played}) · гравців ${thisWeek.players.size}`,
    `   точних рахунків: ${thisWeek.exact} · вгаданих результатів: ${thisWeek.outcome}`
  );
  if (donations.length) lines.push(`⭐ <b>Донати:</b> ${donations.length} · ${donations.reduce((s, d) => s + d.stars, 0)} зірок`);
  if (topTeams.length) {
    lines.push('', '❤️ <b>Улюблені команди:</b>', ...topTeams.map(([id, n], i) => `   ${i + 1}. ${escape(teamName(id))} — ${n}`));
  }
  lines.push('', '🔝 <b>Що робили за тиждень:</b>');
  if (actions.length) lines.push(...actions.map(([a, n]) => `   ${escape(a)} — ${n}`));
  else lines.push(prev ? '   нічого' : '   <i>з’явиться з наступного звіту (зараз — перший знімок)</i>');

  const snapshot = {
    time: now,
    people: people.length,
    active,
    groups,
    usage: { ...usage },
    channels: Object.fromEntries(channels.filter((c) => c.count !== null).map((c) => [c.id, c.count])),
  };
  return { text: lines.join('\n'), snapshot };
}

export async function weeklyReportText(bot, { save = false } = {}) {
  const channels = await Promise.all(
    getChannels().map(async (c) => ({ id: c.id, title: c.title, count: await bot.api.getChatMemberCount(c.id).catch(() => null) }))
  );
  const teams = await getAllTeams().catch(() => []);
  const names = new Map(teams.map((t) => [t.id, t.shortName || t.name]));
  const { text, snapshot } = buildWeeklyReport(statsData(), {
    prev: getMeta('reportSnapshot') || null,
    channels,
    teamName: (id) => names.get(id) || `команда ${id}`,
  });
  if (save) setMeta('reportSnapshot', snapshot);
  return text;
}

export function startWeeklyReport(bot) {
  setInterval(async () => {
    const owner = ownerId();
    if (!owner) return;
    const local = new Date(new Date().toLocaleString('en-US', { timeZone: REPORT_TZ }));
    const week = weekOf();
    if (local.getDay() !== REPORT.day || local.getHours() < REPORT.hour || getMeta('reportWeek') === week) return;
    setMeta('reportWeek', week);
    try {
      await bot.api.sendMessage(owner, await weeklyReportText(bot, { save: true }), { parse_mode: 'HTML' });
    } catch (error) {
      console.error('Тижневий звіт не надіслався:', error.description || error.message);
    }
  }, 10 * MINUTE).unref();
}
