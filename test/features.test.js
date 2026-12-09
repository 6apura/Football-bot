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
  assert.equal(pickMatchOfDay([soon], now), null);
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
