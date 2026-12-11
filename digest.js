// ☀️ Ранковий дайджест: картка «Сьогодні грають».
//
// Щохвилини перевіряємо, чи в якомусь чаті настала година дайджесту (за його часовим
// поясом, див. Налаштування) і чи ми вже надсилали його сьогодні. Спершу — матчі
// улюблених команд, далі — інші матчі дня по турнірах. Немає матчів — нічого не шлемо.

import { InlineKeyboard, InputFile } from 'grammy';
import { getMatchesAround, LEAGUES } from './football.js';
import { getFavorites, getSettings, updateSettings, knownChats } from './db.js';
import { withChat, currentTz } from './settings.js';
import { renderDigestCard } from './cards.js';

const MAX_ROWS = 16;

// Дата "2026-12-08" у часовому поясі чату
const localDay = (date, tz) => new Date(date).toLocaleDateString('sv-SE', { timeZone: tz });
const localHour = (tz) => Number(new Date().toLocaleString('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }));

const ORDER = Object.keys(LEAGUES);
const rank = (m) => {
  const i = ORDER.indexOf(m.competition?.code);
  return i === -1 ? ORDER.length : i;
};

// Матчі на сьогодні для чату: { favorites, groups: [[назва турніру, матчі]], total }
export async function buildDigest(chatId) {
  const tz = currentTz();
  const today = localDay(Date.now(), tz);
  const all = (await getMatchesAround())
    // Лише наші ліги (football-data віддає ще й, наприклад, Чемпіоншип)
    .filter((m) => ORDER.includes(m.competition?.code))
    .filter((m) => localDay(m.utcDate, tz) === today && m.status !== 'POSTPONED' && m.status !== 'CANCELLED')
    .sort((a, b) => rank(a) - rank(b) || Date.parse(a.utcDate) - Date.parse(b.utcDate));

  const favoriteIds = new Set(getFavorites(chatId));
  const isFavorite = (m) => favoriteIds.has(m.homeTeam.id) || favoriteIds.has(m.awayTeam.id);
  const favorites = all.filter(isFavorite);

  const groups = new Map();
  let shown = favorites.length;
  for (const m of all.filter((m) => !isFavorite(m))) {
    if (shown >= MAX_ROWS) break;
    const name = m.competition?.name || 'Інші';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(m);
    shown++;
  }
  return { favorites, groups: [...groups], total: all.length, shown };
}

export const digestKeyboard = () =>
  new InlineKeyboard().text('🔴 Live', 'live').danger().text('🏆 Ліги', 'menu').primary();

// Картка дайджесту (або null, якщо сьогодні матчів немає)
export async function renderDigest(chatId) {
  const digest = await buildDigest(chatId);
  if (!digest.total) return null;
  const dateLabel = new Date().toLocaleDateString('uk-UA', { timeZone: currentTz(), weekday: 'long', day: 'numeric', month: 'long' });
  return renderDigestCard({ ...digest, dateLabel, more: digest.total - digest.shown });
}

// Одна перевірка всіх чатів. render і chats — для тестів
export function digestChecker(bot, { render = renderDigest, chats = knownChats, now = Date.now } = {}) {
  let running = false;

  return async function check() {
    if (running) return;
    running = true;
    try {
      for (const chatId of chats()) {
        const s = getSettings(chatId);
        if (!s.digest || localHour(s.tz) !== s.digest) continue;
        const today = localDay(Date.now(), s.tz);
        if (s.digestDay === today) continue;
        // Спершу малюємо: football-data часто не відповідає саме на початку години. Не вийшло —
        // день не позначаємо, і наступна перевірка (за хвилину) спробує ще, до кінця години
        let png;
        try {
          png = await withChat(chatId, () => render(chatId));
        } catch (error) {
          const last = new Date(now()).getUTCMinutes() >= 58;
          if (last) console.error(`Дайджест для ${chatId} не вийшов за всю годину:`, error.message);
          else console.log(`☀️ Дайджест для ${chatId}: ${error.message} — спробую ще за хвилину`);
          continue;
        }
        updateSettings(chatId, { digestDay: today }); // позначаємо до надсилання, щоб не надіслати двічі
        try {
          if (!png) continue; // сьогодні матчів немає
          await bot.api.sendPhoto(chatId, new InputFile(png, 'today.png'), {
            caption: '☀️ <b>Доброго ранку!</b> Матчі на сьогодні · вимкнути або змінити час — у ⚙️ Налаштуваннях',
            parse_mode: 'HTML',
            reply_markup: digestKeyboard(),
          });
        } catch (error) {
          console.error(`Дайджест для ${chatId} не надіслано:`, error.description || error.message);
        }
      }
    } finally {
      running = false;
    }
  };
}

export function startDigest(bot) {
  setInterval(digestChecker(bot), 60 * 1000);
}
