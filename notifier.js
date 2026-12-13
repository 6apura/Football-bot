// Фонові сповіщення: раз на хвилину перевіряємо матчі і розсилаємо
// ⏰ нагадування + склади, ⚽ голи, 🏁 фінальний рахунок, 🎯 результати прогнозів.
// Що саме і коли надсилати, кожен чат обирає в ⚙️ Налаштуваннях (settings.js).
//
// Скільки це коштує запитів:
// - football-data: 1 запит на хвилину (усі матчі вчора/сьогодні/завтра разом);
// - API-Football (100/день): лише склади і автори голів для матчів улюблених команд,
//   і тільки поки лишається запас — щоб користувачам теж вистачило.

import { getMatchesAround, getMatch } from './football.js';
import { InputFile, InlineKeyboard } from 'grammy';
import { getMatchLineups, getMatchEvents, budgetLeft, recentLiveFixtures, matchForFixture } from './lineups.js';
import { renderMatchCard } from './cards.js';
import {
  allFavoriteTeamIds,
  followersOf,
  getNotified,
  pruneNotified,
  hasPredictions,
  getPrediction,
  pendingPredictionMatchIds,
  settlePredictions,
  getSettings,
  save,
} from './db.js';
import { withChat, withTz } from './settings.js';
import {
  formatReminder,
  formatLineupNotice,
  formatGoal,
  formatDisallowed,
  formatFinal,
  formatPredictResults,
  formatPredictReminder,
} from './format.js';

const MINUTE = 60 * 1000;
const HAS_LINEUP_API = () => Boolean(process.env.API_FOOTBALL_KEY);
const RESERVE = 25; // стільки запитів API-Football лишаємо для команд користувачів

const isLive = (m) => m.status === 'IN_PLAY' || m.status === 'PAUSED';
const isUpcoming = (m) => m.status === 'SCHEDULED' || m.status === 'TIMED';
const scoreOf = (m) => `${m.score.fullTime.home ?? 0}:${m.score.fullTime.away ?? 0}`;

// Очки за прогноз: точний рахунок — 3, вгаданий результат (П1/Н/П2) — 1
export function predictionPoints(prediction, match) {
  const home = match.score.fullTime.home;
  const away = match.score.fullTime.away;
  if (prediction.home === home && prediction.away === away) return 3;
  return Math.sign(prediction.home - prediction.away) === Math.sign(home - away) ? 1 : 0;
}

// 🎯 Прогноз в один клік: найчастіші рахунки сіткою 3×3 (перемога господарів / нічия / перемога гостей)
const QUICK_SCORES = [
  [[1, 0], [2, 0], [2, 1]],
  [[0, 0], [1, 1], [2, 2]],
  [[0, 1], [0, 2], [1, 2]],
];

export function quickScoreKeyboard(matchId, { remindOff = false, custom = true } = {}) {
  const keyboard = new InlineKeyboard();
  for (const row of QUICK_SCORES) {
    for (const [home, away] of row) keyboard.text(`${home} : ${away}`, `qp:${matchId}:${home}:${away}`);
    keyboard.row();
  }
  if (custom) keyboard.text('✍️ Інший рахунок', `pm:${matchId}`);
  if (remindOff) keyboard.row().text('🔕 Не нагадувати про прогнози', 'qpoff');
  return keyboard;
}

// За скільки до матчу улюбленої команди нагадуємо зробити прогноз
const PREDICT_REMIND = 2 * 60 * MINUTE;

export function startNotifier(bot) {
  // makeText — функція, бо текст для кожного чату свій (час у його часовому поясі)
  // → [{ chat, id }] надісланих повідомлень
  async function send(chatIds, makeText, reply_markup) {
    const sent = [];
    for (const chatId of chatIds) {
      try {
        const text = withChat(chatId, makeText);
        const message = await bot.api.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup });
        sent.push({ chat: chatId, id: message.message_id });
      } catch (error) {
        // Наприклад, користувач заблокував бота — просто пропускаємо
        console.error(`Не вдалося надіслати в ${chatId}:`, error.description || error.message);
      }
    }
    return sent;
  }

  // ⚽ У чаті лишається лише останнє повідомлення про гол матчу: нове (гол, скасований гол,
  // фінальний свисток) прибирає попереднє. Спершу надсилаємо нове, потім видаляємо старе —
  // і лише в тих чатах, куди нове справді дійшло
  async function replaceGoalMessages(n, sent, keep = true) {
    const fresh = new Set(sent.map((s) => String(s.chat)));
    const old = n.goalMsgs || [];
    n.goalMsgs = [...old.filter((s) => !fresh.has(String(s.chat))), ...(keep ? sent : [])];
    for (const { chat, id } of old.filter((s) => fresh.has(String(s.chat)))) {
      await bot.api.deleteMessage(chat, id).catch(() => {}); // користувач міг сам видалити
    }
  }

  // Картинка + підпис. Картинку малюємо один раз на кожен часовий пояс (на ній є час матчу),
  // завантажуємо в Telegram один раз, далі шлемо її file_id.
  // Якщо картинка не намалювалась — надсилаємо просто текст
  async function sendCard(chatIds, cardOptions, makeCaption) {
    const sent = [];
    const byTz = Map.groupBy(chatIds, (chatId) => getSettings(chatId).tz);
    for (const [tz, chats] of byTz) {
      let photo;
      try {
        photo = new InputFile(await withTz(tz, () => renderMatchCard(cardOptions)), 'match.png');
      } catch (error) {
        console.error('Не вдалося намалювати картку:', error.message);
        sent.push(...(await send(chats, makeCaption)));
        continue;
      }
      for (const chatId of chats) {
        try {
          const caption = withChat(chatId, makeCaption);
          const message = await bot.api.sendPhoto(chatId, photo, { caption, parse_mode: 'HTML' });
          photo = message.photo.at(-1).file_id;
          sent.push({ chat: chatId, id: message.message_id });
        } catch (error) {
          console.error(`Не вдалося надіслати в ${chatId}:`, error.description || error.message);
        }
      }
    }
    return sent;
  }

  async function tryLineups(match) {
    if (!HAS_LINEUP_API() || budgetLeft() <= RESERVE) return [];
    try {
      return await getMatchLineups(match);
    } catch {
      return [];
    }
  }

  // Події матчу: хто забив, червоні картки (якщо API-Football доступний)
  async function tryEvents(match) {
    if (!HAS_LINEUP_API() || budgetLeft() <= RESERVE) return { fixture: null, events: [] };
    try {
      return await getMatchEvents(match);
    } catch {
      return { fixture: null, events: [] };
    }
  }

  const isGoal = (e) => e.type === 'Goal' && e.detail !== 'Missed Penalty';

  // "67' B. Saka · асист D. Rice" — рядок під рахунком на картці
  function goalNote(goal) {
    if (!goal) return null;
    const time = `${goal.time.elapsed}${goal.time.extra ? '+' + goal.time.extra : ''}'`;
    const kind = goal.detail === 'Own Goal' ? ' (автогол)' : goal.detail === 'Penalty' ? ' (пен.)' : '';
    const assist = goal.assist?.name ? ` · асист ${goal.assist.name}` : '';
    return `${time} ${goal.player?.name || ''}${kind}${assist}`;
  }

  // realtime — цей самий матч з API-Football (live=all), якщо є свіжі дані
  async function handleFavorites(fdMatch, n, followers, realtime) {
    // Рахунок і статус — з API-Football (у реальному часі), решта — з нашого матчу
    const m = realtime
      ? {
          ...fdMatch,
          status: ['HT', 'BT'].includes(realtime.fixture.status.short) ? 'PAUSED' : 'IN_PLAY',
          score: { fullTime: { home: realtime.goals.home ?? 0, away: realtime.goals.away ?? 0 } },
        }
      : fdMatch;
    const now = Date.now();
    const kickoff = Date.parse(m.utcDate);
    const settings = new Map(followers.map((chatId) => [chatId, getSettings(chatId)]));
    const want = (key) => followers.filter((chatId) => settings.get(chatId)[key]);

    // Що вже надіслали кожному чату: { "<chatId>": { reminder, lineup } }
    n.chats ??= {};
    // (n.reminder — старий формат, коли нагадування було одне на всіх)
    const state = (chatId) => (n.chats[chatId] ??= n.reminder ? { reminder: true, lineup: n.lineup } : {});

    // football-data (безкоштовний тариф) інколи віддає застарілу копію, де матч ще «не почався».
    // Матч, який уже йшов, назад у «майбутні» не повертаємо — інакше рахунок скидався на 0:0
    // і бот знову розсилав усі голи
    if (isLive(m) || m.status === 'FINISHED') n.started = true;
    const upcoming = isUpcoming(m) && !n.started;

    // Поки матч не почався, базовий рахунок 0:0 — тоді жоден гол не загубиться
    if (upcoming) n.score = '0:0';

    // Склади беремо щонайбільше раз за перевірку (і лише коли комусь потрібні)
    let lineups = null;
    const getLineups = async () => (lineups ??= await tryLineups(m));

    // ⏰ Нагадування — кожному чату за стільки хвилин, скільки він обрав
    if (upcoming) {
      for (const chatId of followers) {
        const s = settings.get(chatId);
        const st = state(chatId);
        if (st.reminder || !s.remind || kickoff - now > s.remind * MINUTE) continue;
        const withLineups = s.lineups ? await getLineups() : null; // null — склади вимкнені
        await send([chatId], () => formatReminder(m, withLineups));
        st.reminder = true;
        st.lineup = Boolean(withLineups?.length);
      }

      // 🎯 За 2 години — «встигни зробити прогноз» з кнопками рахунку
      for (const chatId of followers) {
        const st = state(chatId);
        const left = kickoff - now;
        if (st.predictAsk || !settings.get(chatId).predictRemind || left > PREDICT_REMIND || left < 10 * MINUTE) continue;
        st.predictAsk = true;
        save();
        // В особистому чаті вже є прогноз — не турбуємо
        if (chatId > 0 && getPrediction(m.id, chatId, chatId)) continue;
        await send([chatId], () => formatPredictReminder(m), quickScoreKeyboard(m.id, { remindOff: true }));
      }
    }

    // 📋 Склади окремим повідомленням, якщо в нагадуванні їх ще не було (перевіряємо раз на 10 хв)
    const waitingLineups = want('lineups').filter((chatId) => {
      const st = state(chatId);
      return !st.lineup && (st.reminder || !settings.get(chatId).remind);
    });
    if (
      waitingLineups.length &&
      kickoff - now <= 50 * MINUTE &&
      now - kickoff < 30 * MINUTE &&
      now - (n.lineupCheck || 0) > 10 * MINUTE
    ) {
      n.lineupCheck = now;
      const found = await getLineups();
      if (found.length) {
        await send(waitingLineups, () => formatLineupNotice(m, found));
        for (const chatId of waitingLineups) state(chatId).lineup = true;
      }
    }

    // ⚽ Голи: порівнюємо рахунок з попереднім (після фінального свистка — вже ні)
    if ((isLive(m) || m.status === 'FINISHED') && !n.final) {
      const score = scoreOf(m);
      const source = realtime ? 'api' : 'fd';
      const goals = (s) => s.split(':').map(Number).reduce((a, b) => a + b, 0);
      // football-data запізнюється: якщо його рахунок "відстає" від уже показаного
      // з API-Football — це не скасований гол, а просто затримка. Чекаємо
      const lagging = source === 'fd' && n.scoreSource === 'api' && n.score && goals(score) < goals(n.score);
      // Рахунок зменшився? Це або скасований гол, або застаріла копія даних.
      // Віримо, лише якщо те саме прийшло двічі поспіль
      const dropped = n.score !== undefined && !lagging && goals(score) < goals(n.score);
      const unconfirmed = dropped && n.drop !== score;
      n.drop = dropped ? score : undefined;

      if (n.score === undefined) {
        n.score = score; // бот щойно запустився посеред матчу — старі голи не розсилаємо
        n.scoreSource = source;
      } else if (score !== n.score && !lagging && !unconfirmed) {
        const [prevHome, prevAway] = n.score.split(':').map(Number);
        const home = m.score.fullTime.home ?? 0;
        const away = m.score.fullTime.away ?? 0;

        const goalFans = want('goals');
        if (home + away < prevHome + prevAway) {
          await replaceGoalMessages(n, await send(goalFans, () => formatDisallowed(m)));
        } else if (goalFans.length) {
          const sides = [];
          if (home > prevHome) sides.push('home');
          if (away > prevAway) sides.push('away');
          // Автора шукаємо, лише якщо за хвилину забила одна команда
          const { fixture, events } = sides.length === 1 ? await tryEvents(m) : { events: [] };
          const goal = events.filter(isGoal).at(-1) || null;
          for (const side of sides) {
            const card = { match: m, fixture, events, headline: 'ГОЛ!', note: goalNote(goal) };
            await replaceGoalMessages(n, await sendCard(goalFans, card, () => formatGoal(m, goal, side)));
          }
        }
        n.score = score;
        n.scoreSource = source;
      }
    }

    // 🏁 Фінальний свисток (не розсилаємо про давно завершені матчі після перезапуску)
    if (m.status === 'FINISHED' && !n.final) {
      n.final = true;
      const finalFans = want('final');
      if (finalFans.length && now - kickoff < 4 * 60 * MINUTE) {
        const { fixture, events } = await tryEvents(m);
        await replaceGoalMessages(n, await sendCard(finalFans, { match: m, fixture, events }, () => formatFinal(m)), false);
      }
    }
  }

  // 🎯 Нараховуємо очки за прогнози і надсилаємо результати в кожен чат
  async function settle(m) {
    const results = settlePredictions(m.id, (p) => predictionPoints(p, m));
    const byChat = Map.groupBy(results, (r) => r.chatId);
    for (const [chatId, list] of byChat) await send([chatId], () => formatPredictResults(m, list));
  }

  // ⏱ Рахунок у реальному часі для матчів улюблених команд.
  // football-data на безкоштовному тарифі запізнюється, тому під час таких матчів
  // раз на 3 хвилини питаємо API-Football (один запит — усі live-матчі одразу).
  // Коли ліміт API-Football підходить до резерву — працюємо лише з football-data
  const LIVE_EVERY = 3 * MINUTE;

  async function realtimeScores(favoriteMatches) {
    const result = new Map();
    const now = Date.now();
    // Матчі, що йдуть або мали б іти (football-data може ще не знати, що матч почався)
    const playing = favoriteMatches.filter(
      (m) => isLive(m) || (m.status !== 'FINISHED' && now >= Date.parse(m.utcDate) && now - Date.parse(m.utcDate) < 150 * MINUTE)
    );
    if (playing.length === 0 || !HAS_LINEUP_API()) return result;

    // Спільно з каналом: один запит на 3 хв, хоч би хто питав
    const fixtures = await recentLiveFixtures({ every: LIVE_EVERY, reserve: RESERVE });
    for (const fixture of fixtures || []) {
      const ours = matchForFixture(fixture, playing);
      if (ours) result.set(ours.id, fixture);
    }
    return result;
  }

  let running = false;
  let tick = 0;

  async function check() {
    if (running) return; // попередня перевірка ще триває
    running = true;
    tick++;
    try {
      const favorites = allFavoriteTeamIds();
      const matches = await getMatchesAround();
      const seen = new Set();
      const isFavorite = (m) => favorites.has(m.homeTeam.id) || favorites.has(m.awayTeam.id);
      const realtime = await realtimeScores(matches.filter(isFavorite));

      for (const m of matches) {
        seen.add(m.id);
        if (isFavorite(m)) {
          const followers = [...new Set([...followersOf(m.homeTeam.id), ...followersOf(m.awayTeam.id)])];
          await handleFavorites(m, getNotified(m.id), followers, realtime.get(m.id));
        }
        if (m.status === 'FINISHED' && hasPredictions(m.id)) await settle(m);
      }

      // Раз на 30 хв: прогнози на матчі поза вікном (наприклад, бот був вимкнений)
      if (tick % 30 === 1) {
        const old = pendingPredictionMatchIds().filter((id) => !seen.has(id)).slice(0, 3);
        for (const id of old) {
          const m = await getMatch(id);
          if (m.status === 'FINISHED') await settle(m);
        }
        pruneNotified();
      }

      save();
    } catch (error) {
      console.error('Помилка перевірки матчів:', error.message);
    } finally {
      running = false;
    }
  }

  check();
  setInterval(check, MINUTE);
  console.log('🔔 Сповіщення увімкнено (перевірка щохвилини)');
  return { check }; // для тестів
}
