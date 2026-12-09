// 📡 Трансляція матчу в одному повідомленні.
//
// Користувач натискає «📡 Трансляція» — бот надсилає картку матчу і далі сам оновлює
// її на місці (editMessageMedia): рахунок, хвилина, голи, вилучення. Коли матч
// завершиться — останнє оновлення з фінальним рахунком.
//
// Економія запитів: усі трансляції беруть дані з ОДНОГО запиту API-Football
// /fixtures?live=all (у ньому вже є події матчів). Він кешується на хвилину і спільний
// з екраном Live і сповіщеннями. Ліміт безкоштовного тарифу — 100 запитів на день.
//
// Трансляції зберігаються у файлі, тому переживають перезапуск бота.

import fs from 'fs';
import path from 'path';
import { InlineKeyboard, InputFile, InputMediaBuilder } from 'grammy';
import { DATA_DIR } from './db.js';
import { withChat } from './settings.js';
import { renderMatchCard } from './cards.js';
import { findFixture, recentLiveFixtures, getFixtureById, budgetLeft } from './lineups.js';

const MINUTE = 60 * 1000;
const UPDATE_EVERY = 2 * MINUTE; // як часто оновлювати картку
const MAX_PER_CHAT = 3;
const MAX_TOTAL = 30;
const RESERVE = 15; // стільки запитів API-Football не чіпаємо (для складів і команд користувачів)

const FILE = path.join(DATA_DIR, 'trackers.json');

// "chatId:messageId" → { chatId, messageId, match, fixtureId, lastKey }
const trackers = new Map();
try {
  for (const t of JSON.parse(fs.readFileSync(FILE, 'utf8'))) trackers.set(`${t.chatId}:${t.messageId}`, t);
} catch {
  // файлу ще немає
}

function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify([...trackers.values()]));
  fs.renameSync(FILE + '.tmp', FILE);
}

const LIVE_STATUSES = ['1H', 'HT', '2H', 'ET', 'BT', 'P', 'SUSP', 'INT', 'LIVE'];
const FINISHED_STATUSES = ['FT', 'AET', 'PEN', 'AWD', 'WO', 'CANC', 'ABD'];

// Наш матч (українські назви, емблеми) + свіжі дані API-Football
function applyFixture(match, fixture) {
  const { short, elapsed, extra } = fixture.fixture.status;
  const status = FINISHED_STATUSES.includes(short)
    ? 'FINISHED'
    : ['HT', 'BT'].includes(short)
      ? 'PAUSED'
      : LIVE_STATUSES.includes(short)
        ? 'IN_PLAY'
        : 'TIMED';
  return {
    ...match,
    status,
    minute: short === 'P' ? 'пен.' : elapsed ? `${elapsed}${extra ? '+' + extra : ''}'` : null,
    score: { fullTime: { home: fixture.goals.home, away: fixture.goals.away } },
  };
}

const teamName = (t) => t.shortName || t.name;
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function caption(match) {
  const title = `<b>${escapeHtml(teamName(match.homeTeam))} — ${escapeHtml(teamName(match.awayTeam))}</b>`;
  if (match.status === 'FINISHED') return `🏁 ${title} · матч завершено`;
  if (match.status === 'TIMED') return `📡 ${title} · трансляція почнеться разом із матчем`;
  return `📡 ${title} · трансляція, оновлюється кожні 2 хв`;
}

const stopKeyboard = () => new InlineKeyboard().text('⏹ Зупинити трансляцію', 'untrack').danger();

async function render(match, fixture) {
  const live = match.status === 'IN_PLAY' || match.status === 'PAUSED';
  return renderMatchCard({
    match,
    events: fixture?.events || [],
    fixture,
    headline: live ? (match.status === 'PAUSED' ? 'ПЕРЕРВА' : `● ${match.minute || 'LIVE'}`) : undefined,
    headlineColor: '#ef4444',
  });
}

// Почати трансляцію: надсилає картку і запам'ятовує повідомлення
export async function startTracking(ctx, match) {
  const chatId = ctx.chat.id;
  const mine = [...trackers.values()].filter((t) => t.chatId === chatId);
  if (mine.some((t) => t.match.id === match.id)) throw new Error('Цей матч уже транслюється в цьому чаті 📡');
  if (mine.length >= MAX_PER_CHAT) throw new Error(`Одночасно можна стежити максимум за ${MAX_PER_CHAT} матчами`);
  if (trackers.size >= MAX_TOTAL) throw new Error('Зараз забагато трансляцій — спробуй трохи пізніше');
  if (budgetLeft() <= RESERVE) throw new Error('Ліміт запитів на live-дані на сьогодні майже вичерпано — спробуй завтра');

  const fixture = await findFixture(match);
  if (!fixture) throw new Error('Не вдалося знайти цей матч у базі live-даних 🤷');
  const current = applyFixture(match, fixture);
  if (current.status === 'FINISHED') throw new Error('Цей матч уже завершився — подивись «⚽ Деталі»');

  const png = await render(current, fixture);
  const message = await ctx.replyWithPhoto(new InputFile(png, 'live.png'), {
    caption: caption(current),
    parse_mode: 'HTML',
    reply_markup: stopKeyboard(),
  });
  trackers.set(`${chatId}:${message.message_id}`, {
    chatId,
    messageId: message.message_id,
    match,
    fixtureId: fixture.fixture.id,
    lastKey: keyOf(current, fixture),
    startedAt: Date.now(),
  });
  persist();
}

// Зупинити трансляцію (кнопка «⏹» під карткою)
export async function stopTracking(ctx) {
  const key = `${ctx.chat.id}:${ctx.callbackQuery.message.message_id}`;
  const existed = trackers.delete(key);
  if (existed) persist();
  await ctx.editMessageCaption({ caption: '⏹ Трансляцію зупинено', reply_markup: new InlineKeyboard() }).catch(() => {});
  return existed;
}

// Що змінилось на картці (якщо нічого — не оновлюємо повідомлення)
const keyOf = (match, fixture) =>
  [match.status, match.minute, match.score.fullTime.home, match.score.fullTime.away, (fixture?.events || []).length].join('|');

async function update(bot, t, match, fixture, done) {
  const key = keyOf(match, fixture);
  if (key !== t.lastKey) {
    const png = await withChat(t.chatId, () => render(match, fixture));
    const media = InputMediaBuilder.photo(new InputFile(png, 'live.png'), { caption: caption(match), parse_mode: 'HTML' });
    await bot.api.editMessageMedia(t.chatId, t.messageId, media, { reply_markup: done ? undefined : stopKeyboard() });
    t.lastKey = key;
  }
}

export function startTracker(bot) {
  let lastRun = 0;
  let running = false;

  async function tick() {
    if (running || trackers.size === 0 || Date.now() - lastRun < UPDATE_EVERY) return;
    running = true;
    lastRun = Date.now();
    try {
      // Спільні live-дані зі сповіщеннями й каналом: один запит на всіх, а не кожному свій
      const live = await recentLiveFixtures({ every: UPDATE_EVERY, reserve: RESERVE });
      if (!live) return; // свіжих даних немає (ліміт чи збій) — спробуємо наступного разу
      for (const [key, t] of trackers) {
        try {
          let fixture = live.find((f) => f.fixture.id === t.fixtureId);
          const kickoff = Date.parse(t.match.utcDate);
          if (!fixture) {
            // Ще не почався — чекаємо (але не довше 30 хв після запланованого початку)
            if (Date.now() < kickoff + 30 * MINUTE) continue;
            // Зник із live — найімовірніше, завершився: беремо фінальний стан
            if (budgetLeft() > RESERVE) fixture = await getFixtureById(t.fixtureId);
            if (!fixture) {
              if (Date.now() > kickoff + 4 * 60 * MINUTE) trackers.delete(key); // щось пішло не так — прибираємо
              continue;
            }
          }
          const match = applyFixture(t.match, fixture);
          const done = match.status === 'FINISHED';
          await update(bot, t, match, fixture, done);
          if (done) trackers.delete(key);
        } catch (error) {
          // Повідомлення видалили або бота заблокували — трансляцію прибираємо
          if (/message to edit not found|bot was blocked|chat not found|MESSAGE_ID_INVALID/i.test(error.message)) trackers.delete(key);
          else if (!/not modified/.test(error.message)) console.error('Трансляція:', error.message);
        }
      }
      persist();
    } finally {
      running = false;
    }
  }

  setInterval(tick, 30 * 1000);
  if (trackers.size) console.log(`📡 Відновлено трансляцій: ${trackers.size}`);
}
