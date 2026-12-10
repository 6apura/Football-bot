import 'dotenv/config';
import { Bot, GrammyError, HttpError, InlineKeyboard, InputFile, InputMediaBuilder, Keyboard } from 'grammy';
import { run, sequentialize } from '@grammyjs/runner';
import {
  LEAGUES,
  getStandings,
  getScorers,
  getUpcomingMatches,
  getRecentResults,
  getLiveMatches,
  findTeam,
  getTeamMatches,
  getAllTeams,
  getSquad,
  getMatch,
  getKnockout,
  getTeam,
} from './football.js';
import {
  formatStandings,
  formatScorers,
  formatUpcoming,
  formatResults,
  formatLive,
  formatTeam,
  formatSquad,
  formatCompare,
  formatLineup,
  formatDetails,
  formatFavorites,
  formatPredictIntro,
  predictionButtonText,
  formatPredictPrompt,
  formatPredictSaved,
  formatLeaderboard,
} from './format.js';
import { compareTeams } from './compare.js';
import { getTeamLineup, getTeamDetails } from './lineups.js';
import {
  renderMatchCard,
  renderCompareCard,
  renderStandingsCard,
  renderLeaguesMenu,
  MENU_LEAGUES,
  renderTeamCard,
  renderWelcomeCard,
  renderFixturesCard,
  renderLiveCard,
  renderScorersCard,
  renderSquadCard,
  renderLineupCard,
  renderFavoritesCard,
  renderLeaderboardCard,
  renderLeagueCard,
  renderSettingsCard,
  renderPredictIntroCard,
  renderPromptCard,
  renderInfoCard,
  renderBracketCard,
  renderPlayerCard,
  renderPlayerCompareCard,
} from './cards.js';
import {
  getFavorites,
  toggleFavorite,
  setPrediction,
  getPrediction,
  leaderboard,
  getSettings,
  updateSettings,
  getChannels,
  addChannel,
  removeChannel,
  MAX_CHANNELS,
  trackChat,
  setOwnerIfMissing,
  weekOf,
  weeklyDue,
  markWeeklySent,
  addDonation,
  getMeta,
  setMeta,
  backupSummary,
  replaceDb,
} from './db.js';
import { startAlerts, notifyStarted, statsText, isOwner, ownerId, startBackup, sendBackup, startWeeklyReport, weeklyReportText } from './owner.js';
import { withChat, TIMEZONES, REMIND_OPTIONS, DIGEST_OPTIONS, cityOf } from './settings.js';
import { startNotifier, quickScoreKeyboard } from './notifier.js';
import { startTracking, stopTracking, startTracker } from './tracker.js';
import { startDigest, renderDigest, digestKeyboard } from './digest.js';
import { startNews } from './news.js';
import { startWebApp, webAppUrl, cardUrl, warmCard, leagueFromQuery, isLiveQuery } from './webapp.js';
import { findPlayer, getPlayerById, getPlayerStats, playerTeam, POSITIONS_UA, COUNTRIES_UA } from './players.js';

if (!process.env.BOT_TOKEN || !process.env.FOOTBALL_API_KEY) {
  console.error('❌ Заповни BOT_TOKEN і FOOTBALL_API_KEY у файлі .env');
  process.exit(1);
}

// Запит до Telegram, що завис, обриваємо за 60 с (за замовчуванням — 500 с: одне завислe
// надсилання фото зупинило б розсилку голів на 8 хвилин). Long polling чекає 30 с — вкладається
const bot = new Bot(process.env.BOT_TOKEN, { client: { timeoutSeconds: 60 } });

// Автоповтор запитів до Telegram: мережа на мить обірвалась — пробуємо ще раз через 3 с;
// Telegram просить зачекати (429, ліміт частоти) — чекаємо, скільки сказано (до 30 с), і повторюємо.
// getUpdates не чіпаємо — runner повторює його сам
bot.api.config.use(async (prev, method, payload, signal) => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prev(method, payload, signal);
    } catch (error) {
      if (method === 'getUpdates' || attempt >= 3 || signal?.aborted) throw error;
      const network = error instanceof HttpError;
      const retryAfter = error instanceof GrammyError && error.error_code === 429 ? error.parameters?.retry_after : null;
      if (!network && !(retryAfter && retryAfter <= 30)) throw error;
      await new Promise((r) => setTimeout(r, network ? 3000 : (retryAfter + 1) * 1000));
    }
  }
});

// Кожне оновлення обробляємо в часовому поясі цього чату (див. settings.js).
// В inline-режимі чату немає — беремо налаштування особистого чату користувача
// Повідомлення обробляються паралельно (див. запуск унизу), але в межах одного чату — по черзі,
// щоб відповіді не перемішались. Повільний запит в одному чаті не гальмує інші
// У групах черга окрема для кожного учасника: повільний запит одного не затримує інших
bot.use(
  sequentialize((ctx) => {
    const chatId = ctx.chat?.id ?? ctx.from?.id;
    if (chatId === undefined) return undefined;
    return ctx.chat && ctx.chat.type !== 'private' && ctx.from ? `${chatId}:${ctx.from.id}` : String(chatId);
  })
);

bot.use((ctx, next) => withChat(ctx.chat?.id ?? ctx.from?.id, next));

// 📈 Статистика: хто й чим користується (лише id і лічильники, без імен і текстів)
bot.use((ctx, next) => {
  try {
    const chatId = ctx.chat?.id ?? ctx.from?.id;
    if (chatId && ctx.chat?.type !== 'channel') trackChat(chatId, actionOf(ctx));
  } catch {
    // статистика не повинна заважати боту
  }
  return next();
});

function actionOf(ctx) {
  const text = ctx.message?.text;
  if (text?.startsWith('/')) return text.split(/[\s@]/)[0];
  if (text) return Object.values(BUTTONS).find((b) => b === text) || 'пошук текстом';
  if (ctx.callbackQuery?.data) return 'кнопка ' + ctx.callbackQuery.data.split(':')[0];
  if (ctx.inlineQuery) return 'inline';
  return null;
}

startAlerts(bot); // ⚠️ помилки — власнику в Telegram

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---------- Клавіатури ----------

// Постійні кнопки внизу екрана (замість звичайної клавіатури)
const BUTTONS = {
  team: '🛡 Команда',
  compare: '⚖️ Порівняти',
  squad: '👥 Склад',
  lineup: '📋 Склад на матч',
  details: '⚽ Деталі матчу',
  favorites: '⭐ Мої команди',
  predict: '🎯 Прогнози',
  leagues: '🏆 Ліги',
  live: '🔴 Live',
  settings: '⚙️ Налаштування',
  player: '👤 Гравець',
  channel: '📣 Канал',
};

// Наш новинний канал (кнопки «📣 Канал»)
const CHANNEL_URL = `https://t.me/${process.env.CHANNEL_USERNAME || 'third_half_ua'}`;

const mainKeyboard = new Keyboard()
  .text(BUTTONS.team)
  .text(BUTTONS.compare)
  .row()
  .text(BUTTONS.squad)
  .text(BUTTONS.lineup)
  .row()
  .text(BUTTONS.details)
  .text(BUTTONS.favorites)
  .row()
  .text(BUTTONS.predict)
  .success()
  .text(BUTTONS.leagues)
  .primary()
  .text(BUTTONS.live)
  .danger()
  .row()
  .text(BUTTONS.player)
  .text(BUTTONS.settings)
  .row()
  .text(BUTTONS.channel)
  .primary()
  .resized()
  .persistent()
  .placeholder('Напиши назву клубу…');

// Кнопки повторюють сітку 3×3 на картинці-меню.
// Кольори кнопок (style) — нова можливість Telegram: primary — синій, danger — червоний, success — зелений
const MENU_BUTTONS = {
  PL: '🏴 АПЛ', PD: '🇪🇸 Ла Ліга', BL1: '🇩🇪 Бундесліга',
  SA: '🇮🇹 Серія A', FL1: '🇫🇷 Ліга 1', UPL: '🇺🇦 УПЛ',
  CL: '🏆 ЛЧ', EL: '🟠 ЛЄ', ECL: '🟢 ЛК',
};

function leaguesKeyboard() {
  const keyboard = new InlineKeyboard();
  MENU_LEAGUES.forEach((league, i) => {
    if (i > 0 && i % 3 === 0) keyboard.row();
    keyboard.text(MENU_BUTTONS[league.code], `league:${league.code}`);
    if (league.cup) keyboard.primary();
  });
  return keyboard.row().text('🔴 Live зараз', 'live').danger().text('🔍 Пошук команди', 'search').success().row().url('📣 Наш канал', CHANNEL_URL);
}

// Меню ліг: картинка + кнопки. Картинку завантажуємо в Telegram один раз,
// далі надсилаємо за file_id (миттєво). Не вийшло намалювати — текстове меню
let menuFileId = null;
const MENU_CAPTION = '🏆 <b>Обери лігу</b> — таблиця, бомбардири, розклад і результати';

async function sendLeaguesMenu(ctx) {
  const options = { caption: MENU_CAPTION, parse_mode: 'HTML', reply_markup: leaguesKeyboard() };
  try {
    if (menuFileId) return await ctx.replyWithPhoto(menuFileId, options);
    const message = await ctx.replyWithPhoto(new InputFile(await renderLeaguesMenu(), 'leagues.png'), options);
    menuFileId = message.photo.at(-1).file_id;
  } catch (error) {
    console.error('Меню ліг картинкою не вийшло:', error.message);
    await ctx.reply('🏆 <b>Обери лігу:</b>', { parse_mode: 'HTML', reply_markup: leaguesKeyboard() });
  }
}

function actionsKeyboard(code) {
  const keyboard = new InlineKeyboard()
    .text('📊 Таблиця', `table:${code}`)
    .text('👟 Бомбардири', `scorers:${code}`)
    .row()
    .text('📅 Розклад', `next:${code}`)
    .text('🏁 Результати', `results:${code}`)
    .row();
  // Сітка плей-оф — є лише для Ліги чемпіонів (дані football-data)
  if (code === 'CL') keyboard.text('🏆 Плей-оф', 'bracket:CL').success().row();
  return keyboard.text('🔴 Live', 'live').danger().text('🏠 Усі ліги', 'menu').primary();
}

// 🏆 Плей-оф Ліги чемпіонів: пари з рахунками, а до старту плей-оф — хто куди проходить
bot.callbackQuery(/^bracket:(\w+)$/, async (ctx) => {
  const code = ctx.match[1];
  await ctx.answerCallbackQuery({ text: 'Малюю сітку...' });
  try {
    const matches = await getKnockout(code);
    const table = matches.length ? [] : await getStandings(code).catch(() => []);
    await replyVisual(ctx, {
      render: () => renderBracketCard({ matches, table }),
      caption: `🏆 <b>${LEAGUES[code]}</b> · плей-оф`,
      text: () =>
        matches.length
          ? '🏆 Плей-оф: картинку не вдалося намалювати, спробуй ще раз'
          : '🏆 Плей-оф стартує в лютому: 1–8 місця — одразу в 1/8 фіналу, 9–24 — раунд плей-оф.',
      reply_markup: actionsKeyboard(code),
    });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`, { reply_markup: actionsKeyboard(code) });
  }
});

// Кнопки під карткою команди, складом, деталями матчу.
// current — що зараз показано (цю кнопку ховаємо)
function teamKeyboard(teamId, current, chatId) {
  const following = getFavorites(chatId).includes(teamId);
  const keyboard = new InlineKeyboard();
  if (current !== 'card') keyboard.text('🛡 Матчі', `card:${teamId}`);
  if (current !== 'squad') keyboard.text('👥 Склад', `squad:${teamId}`);
  if (current !== 'lineup') keyboard.text('📋 На матч', `lineup:${teamId}`);
  if (current !== 'details') keyboard.text('⚽ Деталі', `details:${teamId}`);
  return keyboard
    .row()
    .text(following ? '💔 Не стежити' : '⭐ Стежити', `fav:${teamId}:${current}`)
    .style(following ? 'danger' : 'success')
    .text('🏠 Ліги', 'menu')
    .primary();
}

// ---------- Картинки замість тексту ----------
// Майже всі екрани бот надсилає картинкою (див. cards.js) з коротким підписом і кнопками.
// Якщо намалювати не вдалося — надсилаємо той самий екран текстом, як раніше
async function replyVisual(ctx, { render, caption, text, reply_markup }) {
  let png;
  try {
    await ctx.replyWithChatAction('upload_photo');
    png = await render();
  } catch (error) {
    console.error('Не вдалося намалювати картку:', error.message);
    return ctx.reply(await text(), { parse_mode: 'HTML', reply_markup });
  }
  return ctx.replyWithPhoto(new InputFile(png, 'card.png'), { caption, parse_mode: 'HTML', reply_markup });
}

// Довгий текст (усі події матчу, повне порівняння) ховаємо за кнопкою «📝 Детально».
// Тексти тримаємо в пам'яті: останні 300, після перезапуску бота кнопка просто попросить повторити
const detailTexts = new Map();
let detailCounter = 0;

function detailButton(keyboard, text) {
  const id = ++detailCounter;
  detailTexts.set(id, text);
  if (detailTexts.size > 300) detailTexts.delete(detailTexts.keys().next().value);
  return keyboard.text('📝 Детально', `txt:${id}`);
}

bot.callbackQuery(/^txt:(\d+)$/, async (ctx) => {
  const text = detailTexts.get(Number(ctx.match[1]));
  if (!text) return ctx.answerCallbackQuery({ text: 'Ці дані вже застаріли — запитай ще раз 🙂', show_alert: true });
  await ctx.answerCallbackQuery();
  await ctx.reply(text, { parse_mode: 'HTML' });
});

// ---------- Ліги ----------

// Кожна дія: дані → картинка, підпис, текстовий запасний варіант
const actions = {
  scorers: {
    load: getScorers,
    render: (code, scorers) => renderScorersCard({ leagueName: LEAGUES[code], scorers }),
    caption: '👟 бомбардири',
    text: (code, scorers) => formatScorers(LEAGUES[code], scorers),
  },
  next: {
    load: getUpcomingMatches,
    render: (code, matches) => renderFixturesCard({ leagueName: LEAGUES[code], matches, mode: 'next' }),
    caption: '📅 найближчі матчі',
    text: (code, matches) => formatUpcoming(LEAGUES[code], matches),
  },
  results: {
    load: getRecentResults,
    render: (code, matches) => renderFixturesCard({ leagueName: LEAGUES[code], matches, mode: 'results' }),
    caption: '🏁 результати',
    text: (code, matches) => formatResults(LEAGUES[code], matches),
  },
};

// ---------- /start і /help ----------

// Банер однаковий для всіх — після першого надсилання беремо його за file_id
let welcomeFileId = null;

// Посилання з каналу: t.me/futbol_table_bot?start=table_PL — одразу потрібний екран
async function openDeepLink(ctx, payload) {
  let m;
  if ((m = payload.match(/^table_(\w+)$/)) && LEAGUES[m[1]]) return sendTable(ctx, m[1]);
  if ((m = payload.match(/^team_(\d+)$/))) return sendTeamCard(ctx, await getTeam(Number(m[1])));
  if ((m = payload.match(/^player_([A-Za-z_]+)$/))) return sendPlayer(ctx, m[1].replace(/_/g, ' ').trim());
  if (payload === 'donate') return sendDonate(ctx);
  if (payload === 'app') return sendApp(ctx);
  if (payload === 'live') return sendLive(ctx);
  if ((m = payload.match(/^predict_(\d+)$/))) return askPrediction(ctx, Number(m[1]));
  return false; // channel та невідомі — звичайне привітання
}

bot.command('start', async (ctx) => {
  const payload = ctx.match?.trim();
  if (payload) {
    try {
      if ((await openDeepLink(ctx, payload)) !== false) return;
    } catch (error) {
      console.error('Посилання з каналу не відкрилось:', error.message);
    }
  }
  const name = escapeHtml(ctx.from?.first_name || 'друже');
  const caption =
    `⚽ <b>Привіт, ${name}!</b> Я — твій футбольний помічник.\n\n` +
    '✍️ Напиши назву клубу — <i>Арсенал</i>\n' +
    '⚖️ Або дві через дефіс — <i>Реал - Барселона</i>\n\n' +
    '👇 Кнопки внизу — для всього іншого';
  try {
    const photo = welcomeFileId || new InputFile(await renderWelcomeCard(), 'welcome.png');
    const message = await ctx.replyWithPhoto(photo, { caption, parse_mode: 'HTML', reply_markup: mainKeyboard });
    welcomeFileId ??= message.photo.at(-1).file_id;
  } catch (error) {
    console.error('Банер привітання не вийшов:', error.message);
    await ctx.reply(caption, { parse_mode: 'HTML', reply_markup: mainKeyboard });
  }
  await sendLeaguesMenu(ctx);
});

const HELP_TEXT =
  '❓ <b>Як користуватися</b>\n' +
  '━━━━━━━━━━━━━━━━\n\n' +
  '✍️ <b>Найпростіше — просто напиши:</b>\n' +
  '• <i>Арсенал</i> — картка команди\n' +
  '• <i>Арсенал - Челсі</i> — порівняння і шанси\n\n' +
  '👇 <b>Кнопки внизу екрана:</b>\n' +
  '🛡 Команда — форма, результати й розклад\n' +
  '👥 Склад — гравці команди\n' +
  '📋 Склад на матч — хто грає (стартові 11 і запасні)\n' +
  '⚽ Деталі матчу — голи, картки, заміни, статистика\n' +
  '⚖️ Порівняти — дві команди і шанси на перемогу\n' +
  '⭐ Мої команди — сповіщення про матчі й голи\n' +
  '🎯 Прогнози — гра «Вгадай рахунок», /top — таблиця\n' +
  '🏆 Ліги — таблиці, бомбардири, розклад\n' +
  '🔴 Live — матчі, які йдуть зараз\n' +
  '👤 Гравець — картка гравця з фото і голами (або двох: <i>Мбаппе - Голанд</i>)\n' +
  '📡 Трансляція — кнопка в Live: матч оновлюється в одному повідомленні\n' +
  '📣 Канал — новини, матч дня й результати\n' +
  '☀️ /today — матчі на сьогодні (а щоранку — дайджест)\n' +
  '⚙️ Налаштування — часовий пояс, сповіщення, дайджест\n' +
  '⭐ /donate — підтримати бота зірками Telegram\n\n' +
  '🔎 <b>В будь-якому чаті:</b> напиши <code>@futbol_table_bot Арсенал</code>\n\n' +
  '<blockquote>Натисни кнопку — і бот спитає назву клубу.\n' +
  'У групах: /predict — прогнози, /top — таблиця, щопонеділка — прогнозист тижня.</blockquote>';

bot.command('help', async (ctx) => {
  await ctx.reply(HELP_TEXT, { parse_mode: 'HTML', reply_markup: mainKeyboard });
});

// ---------- Натискання кнопок ліг ----------

bot.callbackQuery('menu', async (ctx) => {
  await ctx.answerCallbackQuery();
  await sendLeaguesMenu(ctx);
});

bot.callbackQuery(/^league:(\w+)$/, async (ctx) => {
  const code = ctx.match[1];
  await ctx.answerCallbackQuery();
  // Лідери таблиці — якщо таблиця встигне завантажитись за 4 секунди
  // (УПЛ і єврокубки після перезапуску бота вантажаться довше — тоді без лідерів)
  const leaders = await Promise.race([
    getStandings(code).then((table) => table.slice(0, 3)),
    new Promise((resolve) => setTimeout(() => resolve([]), 4000)),
  ]).catch(() => []);
  await replyVisual(ctx, {
    render: () => renderLeagueCard({ code, leaders }),
    caption: `<b>${LEAGUES[code]}</b> · 👇 що показати?`,
    text: () => `<b>${LEAGUES[code]}</b>\n━━━━━━━━━━━━━━━━\n\n👇 Що показати?`,
    reply_markup: actionsKeyboard(code),
  });
});

// 📊 Таблиця — картинкою з емблемами. Якщо намалювати не вдалося — текстом
bot.callbackQuery(/^table:(\w+)$/, async (ctx) => {
  await ctx.answerCallbackQuery({ text: 'Малюю таблицю...' });
  await sendTable(ctx, ctx.match[1]);
});

async function sendTable(ctx, code) {
  try {
    await ctx.replyWithChatAction('upload_photo');
    const table = await getStandings(code);
    if (table.length === 0) throw new Error('Таблиця поки недоступна.');
    const png = await renderStandingsCard({ leagueName: LEAGUES[code], code, table });
    await ctx.replyWithPhoto(new InputFile(png, 'table.png'), {
      caption: `📊 <b>${LEAGUES[code]}</b> · турнірна таблиця`,
      parse_mode: 'HTML',
      reply_markup: actionsKeyboard(code).row().text('📝 Таблиця текстом', `tabletext:${code}`),
    });
  } catch (error) {
    console.error('Таблиця картинкою не вийшла:', error.message);
    try {
      await ctx.reply(await actions.tabletext(code), { parse_mode: 'HTML', reply_markup: actionsKeyboard(code) });
    } catch (fallbackError) {
      await ctx.reply(`❌ ${fallbackError.message}`, { reply_markup: actionsKeyboard(code) });
    }
  }
}

bot.callbackQuery(/^(tabletext|scorers|next|results):(\w+)$/, async (ctx) => {
  const [, action, code] = ctx.match;
  await ctx.answerCallbackQuery({ text: 'Завантажую...' });

  try {
    // «📝 Таблиця текстом» — свідомо текстом
    if (action === 'tabletext') {
      const text = formatStandings(LEAGUES[code], await getStandings(code));
      return await ctx.reply(text, { parse_mode: 'HTML', reply_markup: actionsKeyboard(code) });
    }
    const a = actions[action];
    const data = await a.load(code);
    await replyVisual(ctx, {
      render: () => a.render(code, data),
      caption: `<b>${LEAGUES[code]}</b> · ${a.caption}`,
      text: () => a.text(code, data),
      reply_markup: actionsKeyboard(code),
    });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`, { reply_markup: actionsKeyboard(code) });
  }
});

// ---------- Live ----------

async function sendLive(ctx) {
  try {
    const live = await getLiveMatches();
    const count = live.matches.length;
    // 📡 Трансляція — кнопка на кожен матч (лише для тих, що є в нашій базі)
    const keyboard = new InlineKeyboard();
    live.matches
      .filter((m) => m.id)
      .slice(0, 8)
      .forEach((m, i) => {
        if (i > 0 && i % 2 === 0) keyboard.row();
        keyboard.text(`📡 ${m.homeTeam.shortName || m.homeTeam.name} – ${m.awayTeam.shortName || m.awayTeam.name}`, `track:${m.id}`);
      });
    keyboard.row().text('🔄 Оновити', 'live').success().text('🏠 Усі ліги', 'menu').primary();
    await replyVisual(ctx, {
      render: () => renderLiveCard(live),
      caption: count
        ? `🔴 <b>Live</b> · матчів зараз: ${count}` + (live.matches.some((m) => m.id) ? '\n📡 Натисни на матч — і бот вестиме трансляцію в одному повідомленні' : '')
        : '🔴 <b>Live</b> · зараз матчів немає',
      text: () => formatLive(live),
      reply_markup: keyboard,
    });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
}

bot.command('live', sendLive);

// 📡 Трансляція матчу в одному повідомленні (див. tracker.js)
bot.callbackQuery(/^track:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery({ text: '📡 Запускаю трансляцію...' });
  try {
    await ctx.replyWithChatAction('upload_photo');
    const match = await getMatch(Number(ctx.match[1]));
    await startTracking(ctx, match);
  } catch (error) {
    console.error('Трансляція не запустилась:', error.message);
    await ctx.reply(`📡 ${error.message}`);
  }
});

bot.callbackQuery('untrack', async (ctx) => {
  await ctx.answerCallbackQuery({ text: '⏹ Трансляцію зупинено' });
  await stopTracking(ctx);
});

// ☀️ Матчі на сьогодні (те саме, що ранковий дайджест, але будь-коли)
async function sendToday(ctx) {
  try {
    await ctx.replyWithChatAction('upload_photo');
    const png = await renderDigest(ctx.chat.id);
    if (!png) return ctx.reply('📭 Сьогодні в наших лігах матчів немає');
    await ctx.replyWithPhoto(new InputFile(png, 'today.png'), {
      caption: '📅 <b>Матчі на сьогодні</b> · ранковий дайджест налаштовується в ⚙️ Налаштуваннях',
      parse_mode: 'HTML',
      reply_markup: digestKeyboard(),
    });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
}

bot.command('today', sendToday);

// ---------- 📣 Канал з автопостами ----------
// Досить додати бота в канал адміністратором з правом публікувати — і канал підключено.

let newsApi = null; // див. startNews() внизу

const CHANNEL_HELP =
  `📣 <b>Що й коли бот публікуватиме</b> (час: ${cityOf(process.env.CHANNEL_TZ || 'Europe/Prague')}):\n\n` +
  '☀️ <b>09:00</b> — матчі дня + учорашні результати\n' +
  '⭐ <b>10:30</b> — «Матч дня»: прев’ю головного матчу і кнопка прогнозу\n' +
  '📰 <b>Щогодини з 10 до 22</b> — головна новина години окремим постом: фото, суть, цитата, кнопка «Поділитися» (5 сайтів; європейські й українські новини чергуються)\n' +
  '🗳 <b>За годину до топ-матчу</b> — опитування «Хто переможе?», після свистка — скільки вгадали\n' +
  '⚽ <b>Під час топ-матчу</b> — кожен гол з автором (до 15 на день)\n' +
  '🏁 <b>Після свистка</b> — картка топ-матчу (великі клуби, українські клуби) і 🇺🇦 голи українців\n' +
  '🔥 <b>Одразу</b> — гарячі новини про українців і зірок: трансфери, травми, контракти (до 5 на день)\n' +
  (process.env.ANTHROPIC_API_KEY ? '📡 <b>Протягом дня</b> — трансфери й контракти від Фабріціо Романо українською (до 5 на день)\n' : '') +
  '📊 <b>Коли тур зіграно</b> — таблиця ліги (АПЛ, Ла Ліга, Бундесліга, Серія A, Ліга 1, ЛЧ, УПЛ)\n' +
  '🌙 <b>23:30</b> — підсумки дня: найрезультативніший матч, розгром і сенсація\n' +
  '🇺🇦 <b>Понеділок, 10:00</b> — «Українці в Європі»: ігри, хвилини, голи, асисти й оцінки за тиждень\n\n' +
  'Під постами — кнопки, що відкривають бота одразу на таблиці чи гравці.\n' +
  '🤫 З 01:00 до 09:00 бот мовчить. Топ-матчів — не більше 6 на день.\n' +
  'Щоб опублікувати перші пости одразу — /channeltest';

bot.on('my_chat_member', async (ctx) => {
  const chat = ctx.chat;
  if (chat.type !== 'channel') return;
  const member = ctx.myChatMember.new_chat_member;
  const canPost = member.status === 'administrator' && member.can_post_messages;
  const tell = (text) => ctx.api.sendMessage(ctx.from.id, text, { parse_mode: 'HTML' }).catch(() => {});

  if (!canPost) {
    if (removeChannel(chat.id)) {
      console.log(`📣 Канал «${chat.title}» відключено`);
      await tell(`📣 Канал «${escapeHtml(chat.title)}» відключено: у бота більше немає права публікувати.`);
    }
    return;
  }
  const known = getChannels().some((c) => c.id === chat.id);
  if (!known && getChannels().length >= MAX_CHANNELS) {
    await tell(`😔 Бот уже веде максимум каналів (${MAX_CHANNELS}). Цей не підключено.`);
    return;
  }
  addChannel(chat.id, { title: chat.title, username: chat.username || null, addedBy: ctx.from.id, addedAt: Date.now() });
  setOwnerIfMissing(ctx.from.id); // хто підключив перший канал — власник (якщо OWNER_ID не задано)
  console.log(`📣 Канал «${chat.title}» підключено`);
  if (!known) await tell(`✅ Канал «${escapeHtml(chat.title)}» підключено!\n\n${CHANNEL_HELP}`);
});

// 📈 Лише для власника
bot.command('stats', async (ctx) => {
  if (!isOwner(ctx.from?.id)) return ctx.reply('🔒 Ця команда лише для власника бота.');
  try {
    await ctx.reply(await statsText(bot), { parse_mode: 'HTML' });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${escapeHtml(error.message)}`);
  }
});

// 📱 Mini App — застосунок усередині Telegram (див. webapp.js)
async function sendApp(ctx) {
  const url = webAppUrl();
  if (!url) return ctx.reply('📱 Застосунок ще не налаштований.');
  // Кнопка web_app працює лише в особистому чаті; у групі — посилання на бота
  if (ctx.chat.type !== 'private') {
    return ctx.reply('📱 Застосунок відкривається в особистому чаті з ботом 👇', {
      reply_markup: new InlineKeyboard().url('📱 Відкрити бота', `https://t.me/${ctx.me.username}?start=app`),
    });
  }
  await ctx.reply('📱 <b>Футбол у застосунку</b>\nМатчі й live, таблиці, бомбардири і твій профіль прогнозиста — в одному місці', {
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard().webApp('📱 Відкрити застосунок', url),
  });
  return true;
}

bot.command('app', sendApp);

// 💾 Резервна копія даних зараз (щодня о 04:00 вона приходить сама)
// 🎬 Карусель «Матч дня» для TikTok: сама приходить о 10:30, а /tiktok — будь-коли
bot.command('tiktok', async (ctx) => {
  if (!isOwner(ctx.from?.id)) return ctx.reply('🔒 Ця команда лише для власника бота.');
  if (!newsApi) return ctx.reply('⏳ Бот ще запускається, спробуй за хвилину.');
  try {
    await ctx.replyWithChatAction('upload_document');
    if (!(await newsApi.tiktokNow(ctx.chat.id))) await ctx.reply('📭 Сьогодні й завтра матчів у наших лігах немає — спробуй пізніше.');
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${escapeHtml(error.description || error.message)}`);
  }
});

// 📊 Тижневий звіт: сам приходить щонеділі о 20:00, а /report — будь-коли (знімок для порівняння не змінює)
bot.command('report', async (ctx) => {
  if (!isOwner(ctx.from?.id)) return ctx.reply('🔒 Ця команда лише для власника бота.');
  try {
    await ctx.reply(await weeklyReportText(bot), { parse_mode: 'HTML' });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${escapeHtml(error.message)}`);
  }
});

bot.command('backup', async (ctx) => {
  if (!isOwner(ctx.from?.id)) return ctx.reply('🔒 Ця команда лише для власника бота.');
  try {
    if (!(await sendBackup(bot, ctx.chat.id))) await ctx.reply('📭 Даних ще немає');
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${escapeHtml(error.description || error.message)}`);
  }
});

// ♻️ /restore: власник надсилає файл резервної копії (db-….json) — бот показує, що в ньому,
// і після підтвердження замінює всі дані. Перед заміною надсилає копію поточних даних
const pendingRestore = new Map(); // userId → { data, time }

bot.command('restore', async (ctx) => {
  if (!isOwner(ctx.from?.id)) return ctx.reply('🔒 Ця команда лише для власника бота.');
  await ctx.reply(
    '♻️ <b>Відновлення з резервної копії</b>\n\n' +
      'Надішли мені сюди файл <code>db-….json</code> (той, що приходить щоночі або на /backup). ' +
      'Я покажу, що в ньому, і попрошу підтвердити.',
    { parse_mode: 'HTML' }
  );
});

bot.on('message:document', async (ctx, next) => {
  const doc = ctx.message.document;
  if (ctx.chat.type !== 'private' || !isOwner(ctx.from?.id) || !/\.json$/i.test(doc.file_name || '')) return next();
  try {
    if (doc.file_size > 20 * 1024 * 1024) throw new Error('файл завеликий (Telegram віддає ботам до 20 МБ)');
    const file = await ctx.getFile();
    const response = await fetch(`https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${file.file_path}`, {
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`не вдалося завантажити файл (${response.status})`);
    let data;
    try {
      data = JSON.parse(await response.text());
    } catch {
      throw new Error('файл не є JSON — можливо, пошкоджений');
    }
    const s = backupSummary(data);
    pendingRestore.set(ctx.from.id, { data, time: Date.now() });
    await ctx.reply(
      `♻️ <b>Відновити дані з «${escapeHtml(doc.file_name)}»?</b>\n\n` +
        `💬 чатів: ${s.chats}\n⭐ з улюбленими командами: ${s.favorites}\n🎯 прогнозистів: ${s.predictors} · відкритих матчів: ${s.open}\n` +
        `📣 каналів: ${s.channels} · донатів: ${s.donations}\n\n` +
        '⚠️ Усі поточні дані бота буде замінено. Перед цим я надішлю тобі їхню копію.',
      {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard().text('✅ Відновити', 'restore:yes').danger().text('Скасувати', 'restore:no'),
      }
    );
  } catch (error) {
    await ctx.reply(`❌ Не можу відновити: ${escapeHtml(error.message)}`);
  }
});

bot.callbackQuery(/^restore:(yes|no)$/, async (ctx) => {
  const pending = pendingRestore.get(ctx.from.id);
  pendingRestore.delete(ctx.from.id);
  if (!isOwner(ctx.from.id)) return ctx.answerCallbackQuery({ text: '🔒 Лише для власника', show_alert: true });
  await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  if (ctx.match[1] === 'no') return ctx.answerCallbackQuery({ text: 'Скасовано' });
  if (!pending || Date.now() - pending.time > 15 * 60 * 1000) {
    return ctx.answerCallbackQuery({ text: '⌛ Час вийшов — надішли файл ще раз', show_alert: true });
  }
  await ctx.answerCallbackQuery({ text: 'Відновлюю…' });
  try {
    await sendBackup(bot, ctx.chat.id); // копія поточних даних — на випадок, якщо файл був не той
    replaceDb(pending.data);
    await ctx.reply('✅ <b>Дані відновлено.</b> Прогнози, улюблені команди, налаштування й канали — з файлу.', { parse_mode: 'HTML' });
  } catch (error) {
    console.error('Відновлення не вдалося:', error.message);
    await ctx.reply(`❌ Не вдалося відновити: ${escapeHtml(error.description || error.message)}`);
  }
});

bot.command('channel', async (ctx) => {
  const mine = getChannels().filter((c) => c.addedBy === ctx.from?.id);
  const status = mine.length
    ? `✅ Підключено: ${mine.map((c) => `«${escapeHtml(c.title)}»`).join(', ')}\n\n`
    : '📣 <b>Як підключити свій канал</b>\n' +
      '1. Створи канал у Telegram (або відкрий свій)\n' +
      '2. Канал → Адміністратори → Додати адміністратора → знайди мене\n' +
      '3. Залиш право «Публікувати повідомлення» і збережи\n' +
      'Я напишу тобі сюди, коли канал підключиться.\n\n';
  await ctx.reply(status + CHANNEL_HELP, { parse_mode: 'HTML' });
});

bot.command('channeltest', async (ctx) => {
  const mine = getChannels().filter((c) => c.addedBy === ctx.from?.id);
  if (!mine.length) {
    await ctx.reply(
      '📣 Спершу додай мене в свій канал: <b>Канал → Адміністратори → Додати адміністратора</b> → знайди бота ' +
        'і залиш право «Публікувати повідомлення». Тоді я напишу тобі тут.',
      { parse_mode: 'HTML' }
    );
    return;
  }
  if (!newsApi) return ctx.reply('⏳ Бот ще запускається, спробуй за хвилину.');
  await ctx.reply(`⏳ Публікую в: ${mine.map((c) => `«${escapeHtml(c.title)}»`).join(', ')}…`, { parse_mode: 'HTML' });
  try {
    const done = await newsApi.postNow(mine);
    await ctx.reply(`✅ Готово: ${done.join(', ')}.\n\n${CHANNEL_HELP.replace(/\nЩоб опублікувати.*$/s, '')}`, { parse_mode: 'HTML' });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ Не вийшло: ${escapeHtml(error.message)}`);
  }
});

bot.callbackQuery('live', async (ctx) => {
  await ctx.answerCallbackQuery({ text: 'Завантажую...' });
  await sendLive(ctx);
});

// ---------- Команда: картка, склад, склад на матч, деталі ----------

// Картка команди — картинкою; якщо намалювати не вдалося — текстом, як раніше
async function sendTeamCard(ctx, team) {
  const matches = await getTeamMatches(team.id);
  const reply_markup = teamKeyboard(team.id, 'card', ctx.chat.id);
  try {
    await ctx.replyWithChatAction('upload_photo');
    const png = await renderTeamCard(team, matches);
    await ctx.replyWithPhoto(new InputFile(png, 'team.png'), {
      caption: `🛡 <b>${escapeHtml(team.name)}</b>${team.venue ? ` · 🏟 ${escapeHtml(team.venue)}` : ''}`,
      parse_mode: 'HTML',
      reply_markup,
    });
  } catch (error) {
    console.error('Картка команди картинкою не вийшла:', error.message);
    await ctx.reply(formatTeam(team, matches), { parse_mode: 'HTML', reply_markup });
  }
}

async function sendSquad(ctx, team) {
  const full = await getSquad(team.id);
  await replyVisual(ctx, {
    render: () => renderSquadCard(full),
    caption: `👥 <b>${escapeHtml(full.name)}</b> · склад команди`,
    text: () => formatSquad(full),
    reply_markup: teamKeyboard(team.id, 'squad', ctx.chat.id),
  });
}

async function sendLineup(ctx, team) {
  await ctx.replyWithChatAction('typing');
  const data = await getTeamLineup(team.id);
  const keyboard = teamKeyboard(team.id, 'lineup', ctx.chat.id);
  // Якщо склад ще не оголошено — кнопка, щоб перевірити ще раз
  if (data.match && data.lineups.length === 0 && !data.notFound) {
    keyboard.row().text('🔄 Перевірити ще раз', `lineup:${team.id}`);
  }
  if (data.match && data.lineups.length >= 2) {
    const { homeTeam, awayTeam } = data.match;
    return replyVisual(ctx, {
      render: () => renderLineupCard(data),
      caption: `📋 <b>${escapeHtml(homeTeam.shortName || homeTeam.name)} — ${escapeHtml(awayTeam.shortName || awayTeam.name)}</b> · склади`,
      text: () => formatLineup(team, data),
      reply_markup: keyboard,
    });
  }
  // Складів ще немає — картка з поясненням і матчем
  const info = !data.match
    ? { message: 'Зараз немає матчу, для якого відомий склад', match: data.next }
    : data.notFound
      ? { message: 'Не вдалося знайти цей матч у базі складів', match: data.match, matchLabel: 'МАТЧ' }
      : { message: 'Склади ще не оголошені — їх публікують за годину до матчу', match: data.match, matchLabel: 'МАТЧ' };
  await replyVisual(ctx, {
    render: () => renderInfoCard({ team, title: 'Склад на матч', ...info }),
    caption: `📋 <b>${escapeHtml(team.name)}</b> · склад на матч`,
    text: () => formatLineup(team, data),
    reply_markup: keyboard,
  });
}


async function sendDetails(ctx, team) {
  await ctx.replyWithChatAction('typing');
  const data = await getTeamDetails(team.id);
  const keyboard = teamKeyboard(team.id, 'details', ctx.chat.id);
  const text = formatDetails(team, data);

  // Матчу немає (або не знайшли) — картка з поясненням і наступним матчем
  if (!data.match || data.notFound) {
    return replyVisual(ctx, {
      render: () =>
        renderInfoCard({
          team,
          title: 'Деталі матчу',
          message: data.notFound ? 'Не вдалося знайти цей матч у базі подій' : 'Зараз немає матчу, що йде або щойно завершився',
          match: data.notFound ? data.match : data.next,
          matchLabel: data.notFound ? 'МАТЧ' : 'НАСТУПНИЙ МАТЧ',
        }),
      caption: `⚽ <b>${escapeHtml(team.name)}</b> · деталі матчу`,
      text: () => text,
      reply_markup: keyboard,
    });
  }

  // Картка матчу, а всі події текстом — за кнопкою «📝 Детально»
  keyboard.row();
  if (data.isLive) {
    keyboard.text('🔄 Оновити', `details:${team.id}`).success();
    if (data.match.id) keyboard.text('📡 Трансляція', `track:${data.match.id}`).danger();
  }
  detailButton(keyboard, text);
  const { homeTeam, awayTeam } = data.match;
  await replyVisual(ctx, {
    render: () => renderMatchCard(data),
    caption: `⚽ <b>${escapeHtml(homeTeam.shortName || homeTeam.name)} — ${escapeHtml(awayTeam.shortName || awayTeam.name)}</b> · ${data.isLive ? '🔴 LIVE' : 'деталі матчу'}`,
    text: () => text,
    reply_markup: keyboard,
  });
}

const SHOW = {
  team: sendTeamCard,
  squad: sendSquad,
  lineup: sendLineup,
  details: sendDetails,
};

// Знайти команду за назвою і показати потрібне
async function findAndShow(ctx, query, show) {
  try {
    const team = await findTeam(query);
    // Не команда? Може, це гравець (наприклад, просто написали «Мбаппе»)
    if (!team && show === sendTeamCard) {
      const found = await findPlayer(query).catch(() => null);
      if (found) return sendPlayerCard(ctx, found.player, found.others);
    }
    if (!team) {
      await ctx.reply(
        `🤷 Не знайшов команду «${escapeHtml(query)}».\nСпробуй інакше або англійською, наприклад <b>Arsenal</b>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    await show(ctx, team);
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
}

// Кнопки під карткою: 🛡 Матчі, 👥 Склад, 📋 На матч, ⚽ Деталі
bot.callbackQuery(/^(card|squad|lineup|details):(\d+)$/, async (ctx) => {
  const [, action, id] = ctx.match;
  await ctx.answerCallbackQuery({ text: 'Завантажую...' });
  waiting.delete(waitKey(ctx)); // команду обрано кнопкою — назву вже не чекаємо
  try {
    const team = await getTeam(Number(id)); // інформація про команду (кеш)
    await SHOW[action === 'card' ? 'team' : action](ctx, team);
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
});

// ---------- ⭐ Улюблені команди ----------

bot.callbackQuery(/^fav:(\d+):(\w+)$/, async (ctx) => {
  const teamId = Number(ctx.match[1]);
  const current = ctx.match[2];
  try {
    const added = toggleFavorite(ctx.chat.id, teamId);
    await ctx.answerCallbackQuery({
      text: added
        ? '⭐ Тепер стежиш! Надішлю нагадування, склади, голи й рахунок'
        : '💔 Більше не стежиш за цією командою',
      show_alert: added,
    });
    // Оновлюємо кнопку "Стежити" ↔ "Не стежити" в тому ж повідомленні
    await ctx.editMessageReplyMarkup({ reply_markup: teamKeyboard(teamId, current, ctx.chat.id) });
  } catch (error) {
    await ctx.answerCallbackQuery({ text: `❌ ${error.message}`, show_alert: true });
  }
});

async function sendFavorites(ctx) {
  const ids = getFavorites(ctx.chat.id);
  const all = await getAllTeams();
  const teams = ids.map((id) => all.find((t) => t.id === id)).filter(Boolean);
  const keyboard = new InlineKeyboard();
  for (const t of teams) keyboard.text(`🛡 ${t.shortName || t.name}`, `card:${t.id}`).row();
  keyboard.text('➕ Додати команду', 'search').success();
  if (!teams.length) return ctx.reply(formatFavorites(teams), { parse_mode: 'HTML', reply_markup: keyboard });
  await replyVisual(ctx, {
    render: () => renderFavoritesCard(teams),
    caption: '⭐ <b>Мої команди</b> · натисни на команду, щоб відкрити картку\n⚙️ Що й коли надсилати — у Налаштуваннях',
    text: () => formatFavorites(teams),
    reply_markup: keyboard,
  });
}

bot.command('favorites', sendFavorites);

// ---------- 🎯 Гра "Вгадай рахунок" ----------

// Ліги сіткою 3×3, як у головному меню
function predictLeaguesKeyboard() {
  const keyboard = new InlineKeyboard();
  MENU_LEAGUES.forEach((league, i) => {
    if (i > 0 && i % 3 === 0) keyboard.row();
    keyboard.text(MENU_BUTTONS[league.code], `pl:${league.code}`);
    if (league.cup) keyboard.primary();
  });
  return keyboard.row().text('🏆 Таблиця прогнозистів', 'top').success();
}

async function sendPredictIntro(ctx) {
  await replyVisual(ctx, {
    render: renderPredictIntroCard,
    caption: '🎯 <b>Вгадай рахунок</b> · 👇 обери лігу',
    text: formatPredictIntro,
    reply_markup: predictLeaguesKeyboard(),
  });
}

bot.command('predict', sendPredictIntro);

// Список матчів ліги на тиждень, кожен — кнопка
bot.callbackQuery(/^pl:(\w+)$/, async (ctx) => {
  const code = ctx.match[1];
  await ctx.answerCallbackQuery({ text: 'Завантажую...' });
  try {
    const matches = (await getUpcomingMatches(code)).slice(0, 15);
    if (matches.length === 0) {
      await ctx.reply(`📭 У лізі ${LEAGUES[code]} на тиждень матчів немає.`, { reply_markup: predictLeaguesKeyboard() });
      return;
    }
    const keyboard = new InlineKeyboard();
    for (const m of matches) {
      const mine = getPrediction(m.id, ctx.chat.id, ctx.from.id);
      keyboard.text(predictionButtonText(m, mine), `pm:${m.id}`).row();
    }
    keyboard.text('⬅️ Інші ліги', 'predict');
    await ctx.reply(`🎯 <b>${LEAGUES[code]}</b>\n━━━━━━━━━━━━━━━━\n\n👇 Обери матч:`, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
});

bot.callbackQuery('predict', async (ctx) => {
  await ctx.answerCallbackQuery();
  await sendPredictIntro(ctx);
});

// Натиснули на матч — просимо написати рахунок
bot.callbackQuery(/^pm:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await askPrediction(ctx, Number(ctx.match[1]));
});

// Прогноз на конкретний матч: кнопки з рахунками (з меню, з каналу «Матч дня», з Mini App)
async function askPrediction(ctx, matchId) {
  try {
    const match = await getMatch(matchId);
    if (Date.parse(match.utcDate) <= Date.now()) {
      await ctx.reply('⏱ Матч уже почався — прогнози закрито.');
      return;
    }
    setWaiting(ctx, { mode: 'predict', match });
    // Кнопки з найчастішими рахунками; свій — написати (у групі — відповіддю на це повідомлення)
    const hint = ctx.chat.type === 'private' ? '' : '\n<i>Свій рахунок — відповіддю на це повідомлення</i>';
    await ctx.reply(formatPredictPrompt(match).replace('✍️ Напиши рахунок', '👇 Натисни або напиши рахунок') + hint, {
      parse_mode: 'HTML',
      reply_markup: quickScoreKeyboard(match.id, { custom: false }).text('⬅️ Інші матчі', `pl:${match.competition.code}`),
    });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
}

async function savePrediction(ctx, match, text) {
  const parsed = text.match(/^(\d{1,2})\s*[:\-–— ]\s*(\d{1,2})$/);
  if (!parsed) {
    setWaiting(ctx, { mode: 'predict', match }); // чекаємо далі
    await ctx.reply('✍️ Напиши рахунок цифрами, наприклад <b>2:1</b>', {
      parse_mode: 'HTML',
      reply_markup: { force_reply: true, selective: true, input_field_placeholder: '2:1' },
    });
    return;
  }
  if (Date.parse(match.utcDate) <= Date.now()) {
    await ctx.reply('⏱ Не встиг — матч уже почався.');
    return;
  }
  const [home, away] = [Number(parsed[1]), Number(parsed[2])];
  setPrediction(match.id, ctx.chat.id, ctx.from, home, away);
  await ctx.reply(formatPredictSaved(match, home, away), {
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard()
      .text('🎯 Ще прогноз', `pl:${match.competition.code}`)
      .text('🏆 Таблиця', 'top'),
  });
}

// 🎯 Прогноз в один клік: qp:<матч>:<господарі>:<гості>
bot.callbackQuery(/^qp:(\d+):(\d{1,2}):(\d{1,2})$/, async (ctx) => {
  const [, id, home, away] = ctx.match.map(Number);
  try {
    // Telegram чекає відповіді на натискання ~15 с — довше не чекаємо даних матчу
    const match = await Promise.race([getMatch(id), new Promise((resolve) => setTimeout(() => resolve(null), 8000))]);
    if (!match) {
      return ctx.answerCallbackQuery({ text: '⏳ Дані матчу вантажаться довше звичайного — натисни ще раз за хвилину', show_alert: true });
    }
    if (Date.parse(match.utcDate) <= Date.now()) {
      return ctx.answerCallbackQuery({ text: '⏱ Матч уже почався — прогнози закрито', show_alert: true });
    }
    const before = getPrediction(id, ctx.chat.id, ctx.from.id);
    setPrediction(id, ctx.chat.id, ctx.from, home, away);
    waiting.delete(waitKey(ctx));
    const changed = before && (before.home !== home || before.away !== away);
    await ctx.answerCallbackQuery({ text: `${changed ? '🔄 Змінено' : '✅ Прийнято'}: ${home}:${away}. Очки — після свистка` });
    // В особистому чаті — підтвердження повідомленням; у групі лише спливаюче вікно, щоб не засмічувати чат
    if (ctx.chat.type === 'private' && !before) {
      await ctx.reply(formatPredictSaved(match, home, away), {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard().text('🎯 Ще прогноз', `pl:${match.competition.code}`).text('🏆 Таблиця', 'top'),
      });
    }
  } catch (error) {
    console.error(error);
    await ctx.answerCallbackQuery({ text: `❌ ${error.message}`, show_alert: true }).catch(() => {});
  }
});

bot.callbackQuery('qpoff', async (ctx) => {
  updateSettings(ctx.chat.id, { predictRemind: false });
  await ctx.answerCallbackQuery({ text: '🔕 Більше не нагадуватиму. Увімкнути — в ⚙️ Налаштуваннях', show_alert: true });
  await ctx.editMessageReplyMarkup({ reply_markup: quickScoreKeyboard(Number(ctx.callbackQuery.message?.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.split(':')[1])) }).catch(() => {});
});

async function sendLeaderboard(ctx) {
  const rows = leaderboard(ctx.chat.id);
  const reply_markup = new InlineKeyboard().text('🎯 Зробити прогноз', 'predict').success();
  if (!rows.length) return ctx.reply(formatLeaderboard(rows), { parse_mode: 'HTML', reply_markup });
  await replyVisual(ctx, {
    render: () => renderLeaderboardCard(rows),
    caption: '🏆 <b>Таблиця прогнозистів</b> · 🎯 точний рахунок — 3 очки, ✅ результат — 1',
    text: () => formatLeaderboard(rows),
    reply_markup,
  });
}

// 🏆 Прогнозист тижня: щопонеділка о 10:00 (час групи) — підсумок минулого тижня в групах
async function sendWeeklyWinners() {
  const week = weekOf(Date.now() - 7 * 24 * 3600 * 1000);
  for (const [chatId, rows] of weeklyDue(week)) {
    if (chatId > 0) continue; // лише групи
    const tz = getSettings(chatId).tz;
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: tz }));
    if (now.getDay() !== 1 || now.getHours() < 10) continue;
    markWeeklySent(chatId, week); // спершу позначаємо — щоб не надіслати двічі
    const winner = rows[0];
    const fmt = (d) => d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    const from = new Date(week + 'T12:00:00Z');
    const label = `${fmt(from)} — ${fmt(new Date(from.getTime() + 6 * 24 * 3600 * 1000))}`;
    try {
      const png = await renderLeaderboardCard(rows, { title: 'Прогнозист тижня', subtitle: label });
      await bot.api.sendPhoto(chatId, new InputFile(png, 'week.png'), {
        caption:
          `🏆 <b>Прогнозист тижня — ${escapeHtml(winner.name)}!</b>\n` +
          `${winner.points} очок за ${winner.played} прогнозів` + (winner.exact ? `, з них точних: ${winner.exact}` : '') +
          '\n\nНовий тиждень — нові матчі 👇',
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard().text('🎯 Зробити прогноз', 'predict').success().text('🏆 За весь час', 'top'),
      });
    } catch (error) {
      console.error('Прогнозист тижня не надіслався:', error.description || error.message);
    }
  }
}

bot.command('top', sendLeaderboard);

// ---------- ⭐ Підтримати бота зірками Telegram ----------

const DONATE_AMOUNTS = [25, 50, 100, 250];

async function sendDonate(ctx) {
  const keyboard = new InlineKeyboard();
  DONATE_AMOUNTS.forEach((n) => keyboard.text(`⭐ ${n}`, `donate:${n}`));
  await ctx.reply(
    '☕ <b>Підтримати бота</b>\n\n' +
      'Бот безкоштовний і без реклами. Зірки Telegram допомагають платити за сервер і футбольні дані.\n\n' +
      '👇 Обери суму — Telegram сам покаже оплату',
    { parse_mode: 'HTML', reply_markup: keyboard }
  );
  return true;
}

bot.command('donate', sendDonate);

bot.callbackQuery(/^donate:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const stars = Number(ctx.match[1]);
  if (!DONATE_AMOUNTS.includes(stars)) return;
  await ctx.replyWithInvoice(
    `Підтримка бота · ⭐ ${stars}`,
    'Дякуємо, що допомагаєш боту працювати! Зірки йдуть на сервер і футбольні дані.',
    `donate:${stars}`,
    'XTR', // зірки Telegram: провайдер не потрібен
    [{ label: 'Підтримка', amount: stars }],
    { provider_token: '' }
  );
});

// Telegram питає перед оплатою — завжди погоджуємось
bot.on('pre_checkout_query', (ctx) => ctx.answerPreCheckoutQuery(true));

bot.on('message:successful_payment', async (ctx) => {
  const payment = ctx.message.successful_payment;
  const stars = payment.total_amount;
  const total = addDonation(ctx.from.id, stars, payment.telegram_payment_charge_id);
  await ctx.reply(`💛 Дякуємо за ⭐ ${stars}! Це дуже допомагає боту.`);
  const owner = ownerId();
  if (owner) {
    const who = ctx.from.username ? `@${ctx.from.username}` : escapeHtml(ctx.from.first_name || 'хтось');
    await bot.api
      .sendMessage(owner, `⭐ <b>Донат:</b> ${stars} зірок від ${who}\nУсього: ${total} ⭐\n<i>Повернути:</i> <code>/refund ${ctx.from.id} ${escapeHtml(payment.telegram_payment_charge_id)}</code>`, { parse_mode: 'HTML' })
      .catch(() => {});
  }
});

// Обов'язково для платежів: куди звертатись з питаннями
bot.command('paysupport', async (ctx) => {
  const message = ctx.match.trim();
  if (!message) {
    return ctx.reply(
      '💬 Донати — добровільна підтримка, без платних функцій. Оплата пройшла помилково? ' +
        'Напиши одним повідомленням: /paysupport і що сталося — розберемося і за потреби повернемо зірки.'
    );
  }
  const owner = ownerId();
  if (owner) {
    await bot.api
      .sendMessage(owner, `💬 <b>Питання щодо оплати</b> від <code>${ctx.from.id}</code>:\n${escapeHtml(message.slice(0, 1000))}\n\nПовернути: /refund ${ctx.from.id} &lt;charge_id&gt;`, { parse_mode: 'HTML' })
      .catch(() => {});
  }
  await ctx.reply('✅ Передав. Відповідь прийде сюди.');
});

// Лише власник: /refund <userId> <charge_id> — повернути зірки
bot.command('refund', async (ctx) => {
  if (!isOwner(ctx.from?.id)) return;
  const [userId, chargeId] = ctx.match.trim().split(/\s+/);
  try {
    await bot.api.refundStarPayment(Number(userId), chargeId);
    await ctx.reply('✅ Зірки повернуто');
  } catch (error) {
    await ctx.reply(`❌ ${escapeHtml(error.description || error.message)}`);
  }
});
bot.callbackQuery('top', async (ctx) => {
  await ctx.answerCallbackQuery();
  await sendLeaderboard(ctx);
});

// ---------- Режими вводу ----------
// Після натискання кнопки (наприклад «👥 Склад») бот запам'ятовує, що наступне
// повідомлення — це назва клубу для цієї дії. Без кнопки текст = пошук команди.
// Ключ — чат + користувач, щоб у групі не плутати різних людей.

const PROMPTS = {
  team: '🛡 Напиши назву клубу, наприклад: <b>Арсенал</b>',
  squad: '👥 Чий склад показати? Напиши назву клубу, наприклад: <b>Барселона</b>',
  lineup: '📋 Склад на матч якої команди показати? Напиши назву, наприклад: <b>Ювентус</b>',
  details: '⚽ Деталі матчу якої команди показати? Напиши назву, наприклад: <b>Реал</b>',
  compare: '⚖️ Напиши дві команди через дефіс, наприклад: <b>Арсенал - Челсі</b>',
  player: '👤 Напиши прізвище гравця, наприклад: <b>Мбаппе</b> або <b>Mudryk</b>',
};

const waiting = new Map();
const waitKey = (ctx) => `${ctx.chat.id}:${ctx.from.id}`;

function setWaiting(ctx, value) {
  waiting.set(waitKey(ctx), { ...value, time: Date.now() });
}

// Швидкий вибір під підказкою: спершу ⭐ мої команди, далі популярні клуби
const POPULAR_TEAMS = [
  [57, 'Арсенал'], [86, 'Реал Мадрид'], [81, 'Барселона'], [65, 'Ман Сіті'], [64, 'Ліверпуль'],
  [5, 'Баварія'], [524, 'ПСЖ'], [109, 'Ювентус'], [108, 'Інтер'],
];
const PICK_ACTION = { team: 'card', squad: 'squad', lineup: 'lineup', details: 'details' };

// Відомі гравці для швидкого вибору: [кнопка, як шукати]
const POPULAR_PLAYERS = [
  ['Мбаппе', 'Mbappe'], ['Голанд', 'Haaland'], ['Ямаль', 'Yamal'],
  ['Салах', 'Salah'], ['Кейн', 'Harry Kane'], ['Беллінгем', 'Bellingham'],
  ['Мудрик', 'Mudryk'], ['Судаков', 'Sudakov'], ['Довбик', 'Dovbyk'],
];

async function quickPicks(ctx, mode) {
  const keyboard = new InlineKeyboard();
  if (mode === 'player') {
    POPULAR_PLAYERS.forEach(([label, term], i) => {
      if (i > 0 && i % 3 === 0) keyboard.row();
      keyboard.text(label, `pp:${term}`);
    });
    return keyboard;
  }
  if (!PICK_ACTION[mode]) return keyboard; // для порівняння треба дві команди — без швидкого вибору
  const favoriteIds = getFavorites(ctx.chat.id);
  // Список команд потрібен лише для назв улюблених; після перезапуску він вантажиться довго —
  // тоді не чекаємо більше 3 секунд і показуємо тільки популярні клуби
  const all = favoriteIds.length
    ? await Promise.race([getAllTeams(), new Promise((resolve) => setTimeout(() => resolve([]), 3000))]).catch(() => [])
    : [];
  const favorites = favoriteIds
    .map((id) => all.find((t) => t.id === id))
    .filter(Boolean)
    .map((t) => [t.id, t.shortName || t.name, true]);
  const picks = [...favorites, ...POPULAR_TEAMS.filter(([id]) => !favorites.some(([f]) => f === id))].slice(0, 9);
  picks.forEach(([id, name, favorite], i) => {
    if (i > 0 && i % 3 === 0) keyboard.row();
    keyboard.text(favorite ? `⭐ ${name}` : name, `${PICK_ACTION[mode]}:${id}`);
    if (favorite) keyboard.success();
  });
  return keyboard;
}

async function askFor(ctx, mode) {
  setWaiting(ctx, { mode });
  const isGroup = ctx.chat.type !== 'private';
  // У групі просимо відповісти саме на це повідомлення — інакше бот не побачить відповідь
  const reply_markup = isGroup ? { force_reply: true, selective: true } : await quickPicks(ctx, mode);
  const pickHint = isGroup ? '' : PICK_ACTION[mode] ? '\n👇 Або обери команду нижче' : mode === 'player' ? '\n👇 Або обери гравця нижче' : '';
  await replyVisual(ctx, {
    render: () => renderPromptCard(mode),
    caption: PROMPTS[mode] + pickHint,
    text: () => PROMPTS[mode] + pickHint,
    reply_markup,
  });
}

async function handleQuery(ctx, mode, text) {
  if (mode === 'compare') return runCompare(ctx, text);
  if (mode === 'player') return sendPlayer(ctx, text);
  return findAndShow(ctx, text, SHOW[mode]);
}

// ---------- 👤 Гравець ----------

async function sendPlayerCard(ctx, player, others = []) {
  const [team, stats] = await Promise.all([playerTeam(player), getPlayerStats(player)]);
  const keyboard = new InlineKeyboard();
  if (team) keyboard.text(`🛡 ${team.shortName || team.name}`, `card:${team.id}`).primary().row();
  // Інші гравці з таким прізвищем
  others.forEach((p, i) => {
    if (i > 0 && i % 2 === 0) keyboard.row();
    keyboard.text(`👤 ${p.strPlayer}`, `pid:${p.idPlayer}`);
  });
  const statLine = stats.map((s) => `${s.league}: ⚽ ${s.goals}`).join(' · ');
  await replyVisual(ctx, {
    render: () =>
      renderPlayerCard({
        player,
        team,
        stats,
        position: POSITIONS_UA[player.strPosition] || player.strPosition,
        country: COUNTRIES_UA[player.strNationality] || player.strNationality,
      }),
    caption:
      `👤 <b>${escapeHtml(player.strPlayer)}</b>` +
      (team || player.strTeam ? ` · ${escapeHtml(team?.name || player.strTeam)}` : '') +
      (others.length ? '\n👇 Не той? Ось інші гравці з таким іменем' : ''),
    text: () =>
      `👤 <b>${escapeHtml(player.strPlayer)}</b>\n${escapeHtml(team?.name || player.strTeam || '')}\n` +
      `${escapeHtml(POSITIONS_UA[player.strPosition] || player.strPosition || '')}\n${escapeHtml(statLine)}`,
    reply_markup: keyboard,
  });
}

// 👤 vs 👤 «Мбаппе - Голанд». Повертає false, якщо когось не знайшли
async function comparePlayers(ctx, names, { quiet = false } = {}) {
  await ctx.replyWithChatAction('upload_photo');
  const found = await Promise.all(names.map((n) => findPlayer(n).catch(() => null)));
  const missing = names.filter((_, i) => !found[i]);
  if (missing.length) {
    if (!quiet) await ctx.reply(`🤷 Не знайшов гравця: «${escapeHtml(missing.join('», «'))}». Спробуй прізвище латиницею.`);
    return false;
  }
  const [a, b] = await Promise.all(
    found.map(async ({ player }) => {
      const [team, stats] = await Promise.all([playerTeam(player), getPlayerStats(player)]);
      return {
        player,
        team,
        stats,
        position: POSITIONS_UA[player.strPosition] || player.strPosition,
        country: COUNTRIES_UA[player.strNationality] || player.strNationality,
      };
    })
  );
  if (a.player.idPlayer === b.player.idPlayer) {
    await ctx.reply('😄 Це один і той самий гравець. Обери двох різних.');
    return true;
  }
  const total = (p) => p.stats.reduce((s, x) => s + x.goals, 0);
  const keyboard = new InlineKeyboard()
    .text(`👤 ${a.player.strPlayer}`, `pid:${a.player.idPlayer}`)
    .text(`👤 ${b.player.strPlayer}`, `pid:${b.player.idPlayer}`);
  await replyVisual(ctx, {
    render: () => renderPlayerCompareCard(a, b),
    caption: `⚖️ <b>${escapeHtml(a.player.strPlayer)} vs ${escapeHtml(b.player.strPlayer)}</b>\n⚽ ${total(a)} — ${total(b)} голів у топ-лігах цього сезону`,
    text: () =>
      `⚖️ <b>${escapeHtml(a.player.strPlayer)} vs ${escapeHtml(b.player.strPlayer)}</b>\n` +
      `${escapeHtml(a.team?.name || a.player.strTeam || '')} — ${escapeHtml(b.team?.name || b.player.strTeam || '')}\n` +
      `⚽ ${total(a)} — ${total(b)}`,
    reply_markup: keyboard,
  });
  return true;
}

async function sendPlayer(ctx, query) {
  try {
    const pair = splitTeams(query);
    if (pair.length === 2) return void (await comparePlayers(ctx, pair));
    await ctx.replyWithChatAction('upload_photo');
    const found = await findPlayer(query);
    if (!found) {
      return ctx.reply(`🤷 Не знайшов гравця «${escapeHtml(query)}». Спробуй прізвище латиницею, наприклад <b>Mbappe</b>`, {
        parse_mode: 'HTML',
      });
    }
    await sendPlayerCard(ctx, found.player, found.others);
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
}

bot.command('player', commandFor('player'));

// Кнопки: відомий гравець (pp:Mbappe) або конкретний гравець за id (pid:34162098)
bot.callbackQuery(/^pp:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery({ text: 'Шукаю гравця...' });
  waiting.delete(waitKey(ctx));
  await sendPlayer(ctx, ctx.match[1]);
});

bot.callbackQuery(/^pid:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery({ text: 'Завантажую...' });
  try {
    const player = await getPlayerById(ctx.match[1]);
    if (!player) return ctx.reply('🤷 Не вдалося завантажити гравця');
    await sendPlayerCard(ctx, player);
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
});

// /team Арсенал — одразу показує; просто /team — питає назву
function commandFor(mode) {
  return async (ctx) => {
    const query = ctx.match.trim();
    if (!query) return askFor(ctx, mode);
    await handleQuery(ctx, mode, query);
  };
}

bot.command('team', commandFor('team'));
bot.command('squad', commandFor('squad'));
bot.command('lineup', commandFor('lineup'));
bot.command('details', commandFor('details'));
bot.command('compare', commandFor('compare'));

bot.callbackQuery('search', async (ctx) => {
  await ctx.answerCallbackQuery();
  await askFor(ctx, 'team');
});

// ---------- ⚖️ Порівняння команд ----------

// Приймаємо різні роздільники: "Арсенал - Челсі", "Арсенал vs Челсі", "Арсенал, Челсі"
function splitTeams(text) {
  return text.split(/\s+(?:vs\.?|v|проти|-|—|–)\s+|\s*,\s*/i).filter(Boolean);
}

async function buildComparison(text) {
  const parts = splitTeams(text);
  if (parts.length !== 2) return { error: 'format' };
  const [teamA, teamB] = await Promise.all(parts.map(findTeam));
  const missing = [teamA ? null : parts[0], teamB ? null : parts[1]].filter(Boolean);
  if (missing.length) return { error: 'missing', missing };
  if (teamA.id === teamB.id) return { error: 'same' };
  const comparison = await compareTeams(teamA, teamB);
  return { teamA, teamB, comparison, text: formatCompare(comparison) };
}

async function runCompare(ctx, text) {
  try {
    await ctx.replyWithChatAction('typing');
    const result = await buildComparison(text);
    if (result.error === 'format') return askFor(ctx, 'compare');
    if (result.error === 'missing') {
      // Обидві назви — не команди? Може, це гравці: «Мбаппе - Голанд»
      if (result.missing.length === 2 && (await comparePlayers(ctx, result.missing, { quiet: true }))) return;
      await ctx.reply(`🤷 Не знайшов: «${escapeHtml(result.missing.join('», «'))}». Спробуй англійською назвою.`);
      return;
    }
    if (result.error === 'same') {
      await ctx.reply('😄 Це одна й та сама команда. Обери дві різні.');
      return;
    }
    const { teamA, teamB } = result;
    const keyboard = new InlineKeyboard()
      .text(`🛡 ${teamA.shortName || teamA.tla || 'Команда 1'}`, `card:${teamA.id}`)
      .text(`🛡 ${teamB.shortName || teamB.tla || 'Команда 2'}`, `card:${teamB.id}`)
      .row();
    keyboard.text('🏠 Усі ліги', 'menu').primary();
    await replyVisual(ctx, {
      render: () => renderCompareCard(result.comparison),
      caption: `⚖️ <b>${escapeHtml(teamA.shortName || teamA.name)} — ${escapeHtml(teamB.shortName || teamB.name)}</b> · порівняння`,
      text: () => result.text,
      reply_markup: keyboard,
    });
  } catch (error) {
    console.error(error);
    await ctx.reply(`❌ ${error.message}`);
  }
}

// ---------- ⚙️ Налаштування ----------

const remindLabel = (minutes) => (minutes ? `за ${minutes} хв` : 'вимкнено');
const onOff = (value) => (value ? '✅' : '❌');
const digestLabel = (hour) => (hour ? `о ${String(hour).padStart(2, '0')}:00` : 'вимкнено');

function settingsText(s) {
  const now = new Date().toLocaleTimeString('uk-UA', { timeZone: s.tz, hour: '2-digit', minute: '2-digit' });
  return (
    '⚙️ <b>Налаштування</b>\n' +
    '━━━━━━━━━━━━━━━━\n\n' +
    `🕐 Часовий пояс: <b>${cityOf(s.tz)}</b> (зараз ${now})\n` +
    `⏰ Нагадування про матч: <b>${remindLabel(s.remind)}</b>\n` +
    `☀️ Ранковий дайджест: <b>${digestLabel(s.digest)}</b>\n\n` +
    '🔔 <b>Сповіщення про ⭐ мої команди:</b>\n' +
    `${onOff(s.lineups)} Склади на матч\n` +
    `${onOff(s.goals)} Голи\n` +
    `${onOff(s.final)} Фінальний рахунок\n` +
    `${onOff(s.predictRemind)} Нагадати зробити прогноз (за 2 год)\n\n` +
    '<blockquote>Натискай кнопки, щоб змінити. У групі налаштування спільні для всіх.</blockquote>'
  );
}

function settingsKeyboard(s) {
  return new InlineKeyboard()
    .text(`🕐 ${cityOf(s.tz)}`, 'set:tzmenu')
    .text(`⏰ ${remindLabel(s.remind)}`, 'set:remind')
    .text(`☀️ ${digestLabel(s.digest)}`, 'set:digest')
    .row()
    .text(`${onOff(s.lineups)} Склади`, 'set:t:lineups')
    .style(s.lineups ? 'success' : 'danger')
    .text(`${onOff(s.goals)} Голи`, 'set:t:goals')
    .style(s.goals ? 'success' : 'danger')
    .text(`${onOff(s.final)} Фінал`, 'set:t:final')
    .style(s.final ? 'success' : 'danger')
    .row()
    .text(`${onOff(s.predictRemind)} 🎯 Нагадувати про прогноз`, 'set:t:predictRemind')
    .style(s.predictRemind ? 'success' : 'danger');
}

function timezoneKeyboard(current) {
  const keyboard = new InlineKeyboard();
  TIMEZONES.forEach(([zone, city], i) => {
    keyboard.text(zone === current ? `• ${city} •` : city, `set:tz:${i}`);
    if (i % 2 === 1) keyboard.row();
  });
  return keyboard.row().text('⬅️ Назад', 'set:back');
}

// Картка налаштувань: дані для картинки
function settingsCard(s) {
  return renderSettingsCard({
    city: cityOf(s.tz),
    now: new Date().toLocaleTimeString('uk-UA', { timeZone: s.tz, hour: '2-digit', minute: '2-digit' }),
    remind: remindLabel(s.remind),
    digest: digestLabel(s.digest),
    lineups: s.lineups,
    goals: s.goals,
    final: s.final,
    predict: s.predictRemind,
  });
}
const SETTINGS_CAPTION = '⚙️ <b>Налаштування</b> · 👇 натискай кнопки, щоб змінити';

async function sendSettings(ctx) {
  const s = getSettings(ctx.chat.id);
  await replyVisual(ctx, {
    render: () => settingsCard(s),
    caption: SETTINGS_CAPTION,
    text: () => settingsText(s),
    reply_markup: settingsKeyboard(s),
  });
}

// Оновлює повідомлення з налаштуваннями на місці: картинку — новою картинкою,
// старе текстове повідомлення — текстом
async function refreshSettings(ctx, s) {
  if (!ctx.callbackQuery.message?.photo) {
    return ctx.editMessageText(settingsText(s), { parse_mode: 'HTML', reply_markup: settingsKeyboard(s) });
  }
  const png = await settingsCard(s);
  const media = InputMediaBuilder.photo(new InputFile(png, 'settings.png'), { caption: SETTINGS_CAPTION, parse_mode: 'HTML' });
  return ctx.editMessageMedia(media, { reply_markup: settingsKeyboard(s) });
}

bot.command('settings', sendSettings);

bot.callbackQuery(/^set:(.+)$/, async (ctx) => {
  const chatId = ctx.chat.id;
  const [action, value] = ctx.match[1].split(':');
  let s = getSettings(chatId);

  if (action === 'tzmenu') {
    await ctx.answerCallbackQuery();
    const prompt = '🕐 <b>Обери часовий пояс</b> — у ньому бот показуватиме час матчів';
    // На картинці міняємо лише підпис і кнопки, у текстовому повідомленні — текст
    if (ctx.callbackQuery.message?.photo) {
      await ctx.editMessageCaption({ caption: prompt, parse_mode: 'HTML', reply_markup: timezoneKeyboard(s.tz) });
    } else {
      await ctx.editMessageText(prompt, { parse_mode: 'HTML', reply_markup: timezoneKeyboard(s.tz) });
    }
    return;
  }
  if (action === 'tz') s = updateSettings(chatId, { tz: TIMEZONES[Number(value)][0] });
  if (action === 'remind') {
    // Перемикаємо по колу: 15 → 30 → 60 → 120 → вимкнено → 15
    const next = REMIND_OPTIONS[(REMIND_OPTIONS.indexOf(s.remind) + 1) % REMIND_OPTIONS.length];
    s = updateSettings(chatId, { remind: next });
  }
  if (action === 'digest') {
    // По колу: 7 → 8 → 9 → 10 → 12 → вимкнено → 7
    const next = DIGEST_OPTIONS[(DIGEST_OPTIONS.indexOf(s.digest) + 1) % DIGEST_OPTIONS.length];
    s = updateSettings(chatId, { digest: next, digestDay: null }); // новий час — сьогодні теж можна надіслати
  }
  if (action === 't' && ['lineups', 'goals', 'final', 'predictRemind'].includes(value)) s = updateSettings(chatId, { [value]: !s[value] });

  await ctx.answerCallbackQuery({ text: action === 'back' ? undefined : '✅ Збережено' });
  // Нові налаштування — новий часовий пояс для тексту
  await withChat(chatId, () => refreshSettings(ctx, s)).catch((error) => {
    // "message is not modified" — нічого не змінилось, це нормально
    if (!/not modified/.test(error.message)) console.error('Не вдалося оновити налаштування:', error.message);
  });
});

// ---------- Постійні кнопки внизу екрана ----------

bot.hears(BUTTONS.leagues, sendLeaguesMenu);
bot.hears(BUTTONS.live, sendLive);
bot.hears(BUTTONS.favorites, sendFavorites);
bot.hears(BUTTONS.predict, sendPredictIntro);
bot.hears(BUTTONS.settings, sendSettings);
// Нижні кнопки не вміють відкривати посилання, тому надсилаємо повідомлення з кнопкою-посиланням
bot.hears(BUTTONS.channel, (ctx) =>
  ctx.reply(
    '📣 <b>Третій тайм | Футбол</b>\n\n' +
      '📰 Новини європейського й українського футболу\n' +
      '⭐ Матч дня з прогнозом\n' +
      '⚽ Голи й результати топ-матчів\n' +
      '🇺🇦 Українці в Європі — щотижня',
    { parse_mode: 'HTML', reply_markup: new InlineKeyboard().url('📣 Відкрити канал', CHANNEL_URL).primary() }
  )
);
for (const mode of ['team', 'squad', 'lineup', 'details', 'compare', 'player']) {
  bot.hears(BUTTONS[mode], (ctx) => askFor(ctx, mode));
}

// ---------- 🔎 Inline-режим: @futbol_table_bot Арсенал у будь-якому чаті ----------

// Картка-картинка для inline-відповіді. Малюємо її заздалегідь (до 6 с; не встигли — наступний запит уже отримає готову), щоб Telegram
// одразу отримав готовий JPEG. Без домену Mini App картинок немає — тоді лише текст
async function inlineCard(kind, arg, { id, title, description, caption, payload }) {
  const url = cardUrl(kind, arg);
  if (!url) return null;
  const ready = await Promise.race([
    warmCard(kind, arg).then(() => true, () => false),
    new Promise((resolve) => setTimeout(() => resolve(false), 6000)), // не встигли — пропускаємо, малюнок дограється у фоні
  ]);
  if (!ready) return null;
  return {
    type: 'photo',
    id,
    photo_url: url,
    thumbnail_url: url,
    title,
    description,
    caption: `${caption}\n🤖 @${bot.botInfo.username}`,
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard().url('⚽ Відкрити в боті', `https://t.me/${bot.botInfo.username}?start=${payload}`),
  };
}

const tableCard = (code) =>
  inlineCard('table', code, {
    id: `table-${code}`,
    title: `📊 ${LEAGUES[code]}`,
    description: 'Турнірна таблиця картинкою',
    caption: `📊 <b>${LEAGUES[code]}</b> · турнірна таблиця`,
    payload: `table_${code}`,
  });
const liveCard = () =>
  inlineCard('live', 'now', {
    id: 'live',
    title: '🔴 Live — матчі зараз',
    description: 'Рахунки матчів, що йдуть',
    caption: '🔴 <b>Live</b> · рахунки зараз',
    payload: 'live',
  });

bot.on('inline_query', async (ctx) => {
  const query = ctx.inlineQuery.query.trim();
  const results = [];
  try {
    const league = leagueFromQuery(query);
    if (!query) {
      // Порожній запит — підказки: live і таблиці головних ліг
      results.push(...(await Promise.all([liveCard(), ...['PL', 'PD', 'CL', 'UPL', 'BL1', 'SA'].map(tableCard)])).filter(Boolean));
    } else if (isLiveQuery(query)) {
      const card = await liveCard();
      if (card) results.push(card);
      else {
        results.push({
          type: 'article',
          id: 'live-text',
          title: '🔴 Live — матчі зараз',
          input_message_content: { message_text: formatLive(await getLiveMatches()), parse_mode: 'HTML' },
        });
      }
    } else if (league) {
      const card = await tableCard(league);
      if (card) results.push(card);
      else {
        results.push({
          type: 'article',
          id: `table-text-${league}`,
          title: `📊 ${LEAGUES[league]}`,
          input_message_content: { message_text: formatStandings(LEAGUES[league], await getStandings(league)), parse_mode: 'HTML' },
        });
      }
    } else if (query.length >= 2) {
      if (splitTeams(query).length === 2) {
        const result = await buildComparison(query);
        if (result.text) {
          results.push({
            type: 'article',
            id: `cmp-${result.teamA.id}-${result.teamB.id}`,
            title: `⚖️ ${result.teamA.shortName || result.teamA.name} vs ${result.teamB.shortName || result.teamB.name}`,
            description: 'Порівняння команд і шанси на перемогу',
            input_message_content: { message_text: result.text, parse_mode: 'HTML' },
          });
        }
      } else {
        const team = await findTeam(query);
        if (team) {
          const [matches, full] = await Promise.all([getTeamMatches(team.id), getSquad(team.id)]);
          const thumb = team.crest?.endsWith('.png') ? { thumbnail_url: team.crest } : {};
          const card = await inlineCard('team', team.id, {
            id: `team-card-${team.id}`,
            title: `🛡 ${team.name}`,
            description: 'Картка команди: форма, результати, матчі',
            caption: `🛡 <b>${escapeHtml(team.name)}</b>`,
            payload: `team_${team.id}`,
          });
          if (card) results.push(card);
          results.push(
            {
              type: 'article',
              id: `team-${team.id}`,
              title: `🛡 ${team.name}`,
              description: 'Форма, останні результати й найближчі матчі',
              input_message_content: { message_text: formatTeam(team, matches), parse_mode: 'HTML' },
              ...thumb,
            },
            {
              type: 'article',
              id: `squad-${team.id}`,
              title: `👥 Склад: ${team.name}`,
              description: 'Тренер і гравці за позиціями',
              input_message_content: { message_text: formatSquad(full), parse_mode: 'HTML' },
              ...thumb,
            }
          );
        }
      }
    }
  } catch (error) {
    console.error('Inline-запит:', error.message);
  }
  await ctx.answerInlineQuery(results, { cache_time: 60 });
});

// ---------- Звичайний текст ----------
// Стоїть після всіх команд і кнопок, тож сюди потрапляє лише "вільний" текст

bot.on('message:text', async (ctx) => {
  const text = ctx.message.text.trim();
  if (text.startsWith('/')) {
    if (ctx.chat.type === 'private') await ctx.reply('🤔 Не знаю такої команди. Натисни /help');
    return;
  }

  // Кнопку натиснули давно (понад 15 хв) — вже не чекаємо відповіді
  const saved = waiting.get(waitKey(ctx));
  const state = saved && Date.now() - saved.time < 15 * 60 * 1000 ? saved : null;
  waiting.delete(waitKey(ctx));

  if (state?.mode === 'predict') return savePrediction(ctx, state.match, text);

  // У групах реагуємо лише на відповіді боту (щоб не відповідати на всі повідомлення)
  if (ctx.chat.type !== 'private' && !state) return;

  // Якщо перед цим натиснули кнопку — робимо її дію, інакше:
  // "Арсенал - Челсі" → порівняння, "Арсенал" → картка команди
  const mode = state?.mode || (splitTeams(text).length === 2 ? 'compare' : 'team');
  await handleQuery(ctx, mode, text);
});

// Будь-яка інша помилка не повинна "покласти" бота
bot.catch((err) => {
  console.error('Помилка бота:', err.error);
});

// ---------- Запуск ----------

// Службові налаштування профілю не важливі для роботи: якщо Telegram відмовив
// (наприклад, 429 — опис бота можна міняти лише кілька разів на добу), просто пишемо в лог
// Профіль бота (меню команд, описи, кнопка) надсилаємо лише коли він змінився: Telegram суворо
// обмежує частоту цих викликів, а деплоїв буває багато. value — що саме надсилаємо
async function safely(what, call, value) {
  const key = `profile:${what}`;
  const hash = value === undefined ? null : JSON.stringify(value);
  if (hash && getMeta(key) === hash) return;
  try {
    await call();
    if (hash) setMeta(key, hash);
  } catch (error) {
    console.error(`Не вдалося оновити ${what}:`, error.message);
  }
}

// Підказки команд у меню Telegram (кнопка «Меню» біля поля вводу)
const COMMANDS = [
  { command: 'start', description: '🏠 Головне меню' },
  { command: 'live', description: '🔴 Матчі, які йдуть зараз' },
  { command: 'team', description: '🛡 Картка команди' },
  { command: 'squad', description: '👥 Склад команди' },
  { command: 'lineup', description: '📋 Склад на матч' },
  { command: 'details', description: '⚽ Деталі матчу: голи, картки, статистика' },
  { command: 'compare', description: '⚖️ Порівняння і шанси: /compare Арсенал - Челсі' },
  { command: 'favorites', description: '⭐ Мої команди і сповіщення' },
  { command: 'predict', description: '🎯 Гра «Вгадай рахунок»' },
  { command: 'top', description: '🏆 Таблиця прогнозистів' },
  { command: 'settings', description: '⚙️ Часовий пояс і сповіщення' },
  { command: 'today', description: '☀️ Матчі на сьогодні' },
  { command: 'player', description: '👤 Картка гравця: /player Мбаппе' },
  { command: 'channel', description: '📣 Свій канал з автопостами' },
  { command: 'app', description: '📱 Застосунок: матчі, таблиці, мій профіль' },
  { command: 'donate', description: '⭐ Підтримати бота' },
  { command: 'help', description: '❓ Допомога' },
];
const SHORT_DESCRIPTION =

// Опис бота: його видно в профілі та до першого натискання /start
  '⚽ Таблиці, live-рахунки, склади, сповіщення про голи і гра «Вгадай рахунок» по топ-лігах Європи та УПЛ';
const DESCRIPTION =
  '⚽ Футбольна статистика в Telegram\n\n' +
    '📊 Таблиці, 👟 бомбардири, 📅 розклад\n' +
    '🔴 Live-рахунки і ⚽ деталі матчів\n' +
    '🛡 Картка команди, 👥 склад, 📋 склад на матч\n' +
    '⚖️ Порівняння команд і шанси\n' +
    '⭐ Сповіщення про голи улюблених команд\n' +
    '🎯 Гра «Вгадай рахунок» з друзями\n\n' +
    '🏴 АПЛ · 🇪🇸 Ла Ліга · 🇩🇪 Бундесліга · 🇮🇹 Серія А · 🇫🇷 Ліга 1 · 🏆 Ліга чемпіонів · 🇺🇦 УПЛ\n\n' +
    'Натисни «Почати» 👇';

// Не чекаємо: бот починає відповідати одразу, профіль оновлюється паралельно
safely('меню команд', () => bot.api.setMyCommands(COMMANDS), COMMANDS);
safely('короткий опис', () => bot.api.setMyShortDescription(SHORT_DESCRIPTION), SHORT_DESCRIPTION);
safely('опис', () => bot.api.setMyDescription(DESCRIPTION), DESCRIPTION);

// Запуск через grammY runner: оновлення обробляються паралельно.
// (Звичайний bot.start() обробляє їх строго по одному — і після деплою, поки бот
// довантажує дані TheSportsDB, усі чати чекали на один повільний запит.)
//
// Під час оновлення на хостингу стара копія ще кілька секунд працює, і Telegram
// відповідає новій 409 Conflict — runner тоді зупиняється. Не падаємо, а чекаємо і пробуємо знову
let runner = null;
let stopping = false;

// Хостинг перед оновленням надсилає SIGTERM — акуратно зупиняємось
function shutdown() {
  stopping = true;
  if (runner?.isRunning()) runner.stop();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

async function startPolling() {
  for (let attempt = 1; !stopping; attempt++) {
    try {
      runner = run(bot, { runner: { fetch: { allowed_updates: ['message', 'callback_query', 'inline_query', 'my_chat_member', 'pre_checkout_query'] } } });
      if (attempt === 1 || runner.isRunning()) console.log('✅ Бот запущений! Напиши йому /start у Telegram');
      await runner.task();
      if (stopping) return; // нормальна зупинка
    } catch (error) {
      if (stopping) return;
      const wait = Math.min(5 * attempt, 30);
      console.error(`Бот не зміг стартувати (${error.message}), повтор через ${wait} с`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
}

startPolling();
notifyStarted(bot);

// Заздалегідь завантажуємо список команд, щоб перший пошук відповів швидко
getAllTeams()
  .then((teams) => console.log(`📋 Завантажено команд для пошуку: ${teams.length}`))
  .catch((error) => console.error('Не вдалося завантажити команди:', error.message));

startNotifier(bot);
startBackup(bot);
startWeeklyReport(bot);

// 📱 Mini App: вебсервер і кнопка «📱 Застосунок» біля поля вводу в особистих чатах
startWebApp({
  username: () => {
    try {
      return bot.botInfo.username;
    } catch {
      return null; // бот ще стартує
    }
  },
});
if (webAppUrl()) {
  safely('кнопка застосунку', () =>
    bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: '📱 Застосунок', web_app: { url: webAppUrl() } } }),
    webAppUrl()
  );
}
startTracker(bot);
startDigest(bot);
newsApi = startNews(bot);
setInterval(() => sendWeeklyWinners().catch((e) => console.error('Прогнозист тижня:', e.message)), 10 * 60 * 1000);

// Випадкова помилка в асинхронному коді не повинна вбивати весь процес
process.on('unhandledRejection', (error) => console.error('Необроблена помилка:', error));
