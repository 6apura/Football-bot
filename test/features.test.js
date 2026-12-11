import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Inline: ліга з запиту і live', async () => {
  const { leagueFromQuery, isLiveQuery } = await import('../webapp.js');
  assert.equal(leagueFromQuery('АПЛ'), 'PL');
  assert.equal(leagueFromQuery("прем'єр-ліга"), 'PL');
  assert.equal(leagueFromQuery('Ла Ліга'), 'PD');
  assert.equal(leagueFromQuery('серія а'), 'SA');
  assert.equal(leagueFromQuery('Бундесліга'), 'BL1');
  assert.equal(leagueFromQuery('ліга 1'), 'FL1');
  assert.equal(leagueFromQuery('ЛЧ'), 'CL');
  assert.equal(leagueFromQuery('ліга європи'), 'EL');
  assert.equal(leagueFromQuery('упл'), 'UPL');
  assert.equal(leagueFromQuery('Арсенал'), null);
  assert.equal(leagueFromQuery('Лестер'), null); // «ле» — лише окремим словом
  assert.equal(leagueFromQuery('Лечче'), null);
  assert.ok(isLiveQuery('live'));
  assert.ok(isLiveQuery('Лайв'));
  assert.ok(!isLiveQuery('Ліверпуль'));
});

test('Inline: посилання на картку підписане, без домену — немає', async () => {
  process.env.BOT_TOKEN = '123:TEST';
  const { cardUrl } = await import('../webapp.js');
  delete process.env.WEBAPP_URL;
  delete process.env.RAILWAY_PUBLIC_DOMAIN;
  assert.equal(cardUrl('table', 'PL'), null);
  process.env.WEBAPP_URL = 'https://example.app/';
  const url = cardUrl('table', 'PL');
  assert.match(url, /^https:\/\/example\.app\/card\/table\/PL\.jpg\?v=\d+&s=[0-9a-f]{24}$/);
  assert.equal(cardUrl('table', 'XX'), null); // невідома ліга
  assert.equal(cardUrl('team', 'abc'), null);
  delete process.env.WEBAPP_URL;
});

test('Матч дня: топ-матч сьогодні, не раніше ніж за годину; дрібниці — ні', async () => {
  const { pickMatchOfDay } = await import('../news.js');
  const now = Date.parse('2026-12-09T10:30:00Z');
  const at = (h) => new Date(now + h * 3600e3).toISOString();
  const m = (id, code, home, away, h, status = 'TIMED') => ({
    id, status, utcDate: at(h), competition: { code },
    homeTeam: { id: home, name: `T${home}`, shortName: `T${home}` }, awayTeam: { id: away, name: `T${away}`, shortName: `T${away}` },
  });
  const ordinary = m(1, 'FL1', 900, 901, 5);
  const bigPl = m(2, 'PL', 57, 61, 8); // Арсенал — Челсі
  const soon = m(3, 'CL', 86, 81, 0.5); // Реал — Барса, але за пів години
  const tomorrow = m(4, 'CL', 5, 524, 20); // наступного дня
  assert.equal(pickMatchOfDay([ordinary, bigPl, soon, tomorrow], now)?.id, 2);
  assert.equal(pickMatchOfDay([ordinary], now), null);
  assert.equal(pickMatchOfDay([ordinary], now, now, 1)?.id, 1); // для /tiktok годиться й звичайний
  assert.equal(pickMatchOfDay([bigPl, tomorrow], now, now + 24 * 3600e3)?.id, 4);
  assert.equal(pickMatchOfDay([soon], now), null);
});

test('Анонсований матч дня: стежимо за голами й результатом, навіть якщо великий клуб один', async () => {
  const { isFollowed } = await import('../news.js');
  const m = (id, home, away) => ({ id, competition: { code: 'EL' }, homeTeam: { id: home, name: `T${home}` }, awayTeam: { id: away, name: `T${away}` } });
  const juve = m(7, 900, 109); // Хапоель — Ювентус
  assert.equal(isFollowed(juve, 7), true);
  assert.equal(isFollowed(juve, 8), false); // анонсували інший матч
  assert.equal(isFollowed(juve, null), false);
  assert.equal(isFollowed(juve, undefined), false); // стан від старої версії бота
  assert.equal(isFollowed(m(9, 57, 61), 7), true); // топ-матч — завжди
});

test('Ранковий дайджест: збій завантаження — пробуємо ще, надсилаємо рівно один раз', async () => {
  const { digestChecker } = await import('../digest.js');
  const { updateSettings, getSettings } = await import('../db.js');
  const chat = 777001;
  const hour = new Date().getUTCHours();
  // Пояс, де зараз 12-та: година дайджесту не може бути 0 (0 — вимкнено)
  const shift = 12 - hour;
  const tz = shift === 0 ? 'Etc/GMT' : `Etc/GMT${shift > 0 ? '-' : '+'}${Math.abs(shift)}`;
  updateSettings(chat, { tz, digest: 12 });
  let [renders, sent] = [0, 0];
  const bot = { api: { sendPhoto: async () => void sent++ } };
  const render = async () => {
    if (++renders === 1) throw new Error('The operation was aborted due to timeout');
    return Buffer.from('png');
  };
  const check = digestChecker(bot, { render, chats: () => [chat], now: () => Date.parse('2026-12-11T08:00:26Z') });
  await check();
  assert.equal(sent, 0);
  assert.equal(getSettings(chat).digestDay, undefined); // день не «згорів»
  await check();
  await check();
  assert.deepEqual([renders, sent], [2, 1]);
});

test('Прогнози вболівальників: частки в сумі 100 і найчастіший рахунок', async () => {
  const { setPrediction, predictionSplit } = await import('../db.js');
  const user = (id) => ({ id, first_name: 'U' });
  setPrediction(777, 1, user(1), 2, 1);
  setPrediction(777, 2, user(2), 2, 1);
  setPrediction(777, 3, user(3), 1, 1);
  const s = predictionSplit(777);
  assert.equal(s.total, 3);
  assert.equal(s.home + s.draw + s.away, 100);
  assert.equal(s.topScore, '2:1');
  assert.equal(predictionSplit(778).total, 0);
});

test('Відновлення: перевіряє файл і замінює дані', async () => {
  const { backupSummary, replaceDb, getFavorites } = await import('../db.js');
  assert.throws(() => backupSummary([]), /не резервна копія/);
  assert.throws(() => backupSummary({ hello: 1 }), /немає даних бота/);
  assert.throws(() => backupSummary({ favorites: [] }), /пошкоджене поле/);
  const backup = { favorites: { 5: [57] }, points: { 5: { 9: { points: 3 } } }, users: { 5: {} } };
  assert.deepEqual(backupSummary(backup), { chats: 1, favorites: 1, predictors: 1, open: 0, channels: 0, donations: 0 });
  replaceDb(backup);
  assert.deepEqual(getFavorites(5), [57]);
});

test('Тижневий звіт: нові, активні, прогнози тижня, різниця з минулим знімком', async () => {
  const { buildWeeklyReport, trend } = await import('../owner.js');
  const { weekOf } = await import('../db.js');
  const now = Date.parse('2026-12-13T19:00:00Z'); // неділя
  const day = 24 * 3600e3;
  const data = {
    users: {
      1: { first: now - 2 * day, last: now - day, n: 5 }, // новий і активний
      2: { first: now - 10 * day, last: now - 20 * day, n: 1 }, // новий минулого тижня, неактивний
      3: { first: now - 30 * day, last: now - 3 * day, n: 9 },
      '-100': { first: now - 30 * day, last: now, n: 3 }, // група
    },
    weekly: {
      1: { weeks: { [weekOf(now)]: { 1: { played: 4, exact: 1, outcome: 2 } }, [weekOf(now - 7 * day)]: { 1: { played: 2 } } } },
      '-100': { weeks: { [weekOf(now)]: { 3: { played: 3, exact: 0, outcome: 1 } } } },
    },
    favorites: { 1: [57, 86], 3: [57] },
    usage: { таблиця: 30, live: 10 },
    donations: [{ userId: 1, stars: 50, time: now - day }],
  };
  const prev = { people: 2, active: 1, groups: 1, usage: { таблиця: 20, live: 10 }, channels: { '-5': 90 } };
  const { text, snapshot } = buildWeeklyReport(data, {
    now, prev, channels: [{ id: -5, title: 'Канал', count: 100 }], teamName: (id) => ({ 57: 'Арсенал', 86: 'Реал' })[id],
  });
  assert.match(text, /Люди:<\/b> 3 \(↑1\)/);
  assert.match(text, /нових: 1 \(минулого тижня 1\) · активних: 2 \(↑1\)/);
  assert.match(text, /Групи:<\/b> 1 \(=\)/);
  assert.match(text, /«Канал»:<\/b> 100 \(↑10\)/);
  assert.match(text, /зіграно 7 \(минулого тижня 2\) · гравців 2/);
  assert.match(text, /Донати:<\/b> 1 · 50 зірок/);
  assert.match(text, /1\. Арсенал — 2/);
  assert.match(text, /таблиця — 10/);
  assert.doesNotMatch(text, /live —/); // за тиждень не користувались
  assert.equal(snapshot.people, 3);
  assert.equal(snapshot.channels[-5], 100);
  assert.equal(trend(5, undefined), '5');
  assert.equal(trend(3, 7), '3 (↓4)');
});

test('TikTok: підпис із хештегами без пробілів і розмітки', async () => {
  const { tiktokCaption } = await import('../news.js');
  const text = tiktokCaption({ homeTeam: { name: 'Реал Мадрид' }, awayTeam: { name: 'Ман Сіті' }, competition: { code: 'CL' } });
  assert.match(text, /Реал Мадрид — Ман Сіті: хто переможе/);
  assert.match(text, /#реалмадрид #мансіті #лігачемпіонів/);
  assert.doesNotMatch(text, /</);
});

test('TikTok: результати вчора, вікторина, бомбардири', async () => {
  const { pickResults, pickQuizTeams, pickTopScorers } = await import('../tiktokPosts.js');
  const now = Date.parse('2026-12-10T12:00:00Z');
  const match = (id, code, home, away, score, day = '09', status = 'FINISHED') => ({
    id, status, utcDate: `2026-12-${day}T20:00:00Z`, competition: { code },
    homeTeam: { id: id * 1000, name: home }, awayTeam: { id: id * 1000 + 1, name: away }, score: { fullTime: { home: score[0], away: score[1] } },
  });
  const results = pickResults([
    match(1, 'CL', 'Ланс', 'Буде-Глімт', [4, 0]), match(2, 'CL', 'Слован', 'Шахтар', [0, 3]),
    match(3, 'CL', 'ПСВ', 'Порту', [1, 1], '08'), match(4, 'ELC', 'Дербі', 'Бристоль', [3, 0]), match(5, 'CL', 'Бетіс', 'Комо', [null, null], '09', 'TIMED'),
  ], now);
  assert.deepEqual(results.map((m) => m.id), [2, 1]); // перемога українців — перша; позавчора, чужі ліги й незіграні — ні

  const teams = [57, 61, 64, 900, 901, 902].map((id) => ({ id, crest: 'x', leagueCode: 'PL' }));
  const quiz = pickQuizTeams(teams, now);
  assert.equal(new Set(quiz.map((t) => t.id)).size, 3);
  assert.deepEqual(quiz, pickQuizTeams(teams, now + 3600e3)); // того ж дня — ті самі
  assert.notDeepEqual(quiz, pickQuizTeams(teams, now + 24 * 3600e3));
  assert.deepEqual(pickQuizTeams([], now), []);

  const top = pickTopScorers([{ goals: 7, assists: null, n: 'a' }, { goals: 7, assists: 2, n: 'b' }, { goals: 12, n: 'c' }]);
  assert.deepEqual(top.map((s) => s.n), ['c', 'b', 'a']);
});

test('Сповіщення: разовий тайм-аут мовчить, повторний — ні', async () => {
  const { worthAlert } = await import('../owner.js');
  const hits = new Map();
  const error = 'Помилка перевірки матчів: The operation was aborted due to timeout';
  const at = (minutes) => worthAlert(error, 'k', hits, minutes * 60e3);
  assert.deepEqual([at(0), at(20), at(21), at(22)], [false, false, false, true]);
  assert.equal(worthAlert('TypeError: x is not a function', 'z', hits), true);
});
