import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { predictionPoints } from '../notifier.js';
import { predict, teamStats } from '../compare.js';
import { searchTermsFor } from '../players.js';
import { weekKey, sameClub, weekSummary } from '../ukrainians.js';

const match = (home, away) => ({ score: { fullTime: { home, away } } });

test('Прогнози: 3 за точний рахунок, 1 за результат, 0 — мимо', () => {
  assert.equal(predictionPoints({ home: 2, away: 1 }, match(2, 1)), 3);
  assert.equal(predictionPoints({ home: 3, away: 0 }, match(2, 1)), 1);
  assert.equal(predictionPoints({ home: 1, away: 1 }, match(0, 0)), 1);
  assert.equal(predictionPoints({ home: 0, away: 2 }, match(2, 1)), 0);
});

test('Модель Пуассона: відсотки дають 100, сильніший — фаворит, свій стадіон допомагає', () => {
  const strong = { attack: 1.6, defence: 0.6 };
  const weak = { attack: 0.7, defence: 1.4 };
  const p = predict(strong, weak, null);
  assert.equal(p.winA + p.draw + p.winB, 100);
  assert.ok(p.winA > p.winB);
  const even = { attack: 1, defence: 1 };
  assert.ok(predict(even, even, 'A').winA > predict(even, even, null).winA);
  assert.match(p.likelyScore, /^\d+:\d+$/);
});

test('Статистика команди: перемоги, нічиї, поразки, форма', () => {
  const m = (home, away, h, a) => ({ homeTeam: { id: home }, awayTeam: { id: away }, score: { fullTime: { home: h, away: a } } });
  const s = teamStats(1, [m(1, 2, 2, 0), m(3, 1, 1, 1), m(1, 4, 0, 3)]);
  assert.deepEqual([s.wins, s.draws, s.losses, s.points], [1, 1, 1, 4]);
  assert.deepEqual(s.form, ['W', 'D', 'L']);
  assert.equal(s.scoredPerGame, 1);
});

test('Пошук гравця: українські імена → латиниця', () => {
  assert.ok(searchTermsFor('Мбаппе').includes('Mbappe'));
  assert.ok(searchTermsFor('Михайло Мудрик').includes('Mudryk'));
  assert.ok(searchTermsFor('Шевченко').includes('shevchenko'));
  assert.deepEqual(searchTermsFor('Saka'), ['Saka']);
});

test('Українці: тиждень, клуби, підсумок', () => {
  assert.equal(weekKey('2026-12-07'), '2026-12-07'); // понеділок
  assert.equal(weekKey('2026-12-13'), '2026-12-07'); // неділя того ж тижня
  assert.equal(weekKey('2026-12-14'), '2026-12-14');
  assert.ok(sameClub('Paris SG', 'Paris Saint Germain'));
  assert.ok(sameClub('AS Roma', 'Roma'));
  assert.ok(!sameClub('Real Madrid', 'Real Betis'));

  const rows = weekSummary({
    'Довбик': [{ fixture: 1, minutes: 90, goals: 1, assists: 0, rating: 7.5, team: 'Рома' }, { fixture: 2, minutes: 60, goals: 1, assists: 1, rating: 8.1, team: 'Рома' }],
    'Ярмолюк': [{ fixture: 3, minutes: 90, goals: 0, assists: 0, rating: 6.8, team: 'Брентфорд' }],
    'Лунін': [{ fixture: 4, minutes: 0, goals: 0, assists: 0, rating: null, team: 'Реал' }],
  });
  assert.deepEqual(rows.map((r) => r.ua), ['Довбик', 'Ярмолюк']); // хто не грав — не показуємо
  assert.deepEqual([rows[0].apps, rows[0].minutes, rows[0].goals, rows[0].assists], [2, 150, 2, 1]);
  assert.equal(rows[0].rating.toFixed(1), '7.8');
});

test('Тиждень прогнозів — дата понеділка', async () => {
  const { weekOf } = await import('../db.js');
  assert.equal(weekOf(Date.parse('2026-12-08T10:00:00Z')), '2026-12-07'); // вівторок
  assert.equal(weekOf(Date.parse('2026-12-07T00:30:00Z')), '2026-12-07'); // понеділок
  assert.equal(weekOf(Date.parse('2026-12-13T23:00:00Z')), '2026-12-07'); // неділя
});

test('Відмінювання: 1 гол, 3 голи, 11 голів, 22 голи', async () => {
  const { plural } = await import('../news.js');
  const w = ['гол', 'голи', 'голів'];
  assert.equal(plural(1, w), '1 гол');
  assert.equal(plural(3, w), '3 голи');
  assert.equal(plural(11, w), '11 голів');
  assert.equal(plural(22, w), '22 голи');
  assert.equal(plural(5, w), '5 голів');
});

test('Прогноз в один клік: 9 рахунків сіткою 3×3 + свій рахунок', async () => {
  const { quickScoreKeyboard } = await import('../notifier.js');
  const rows = quickScoreKeyboard(42).inline_keyboard;
  assert.deepEqual(rows.slice(0, 3).map((r) => r.length), [3, 3, 3]);
  assert.equal(rows[0][2].callback_data, 'qp:42:2:1');
  assert.equal(rows[1][0].callback_data, 'qp:42:0:0');
  assert.equal(rows[3][0].callback_data, 'pm:42');
  const reminder = quickScoreKeyboard(42, { remindOff: true }).inline_keyboard;
  assert.equal(reminder.at(-1)[0].callback_data, 'qpoff');
  assert.equal(quickScoreKeyboard(42, { custom: false }).inline_keyboard.flat().length, 9);
});

test('Mini App: підпис Telegram (initData) — справжній приймаємо, підроблений і старий ні', async () => {
  const crypto = await import('node:crypto');
  const { checkInitData } = await import('../webapp.js');
  const token = '123:TEST';
  const sign = (fields) => {
    const check = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
    const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
    return new URLSearchParams({ ...fields, hash }).toString();
  };
  const user = JSON.stringify({ id: 42, first_name: 'Вова' });
  const now = Math.floor(Date.now() / 1000);
  assert.equal(checkInitData(sign({ auth_date: now, user }), token)?.id, 42);
  assert.equal(checkInitData(sign({ auth_date: now, user }).replace('42', '43'), token), null); // підробили id
  assert.equal(checkInitData(sign({ auth_date: now, user }), '123:OTHER'), null); // чужий бот
  assert.equal(checkInitData(sign({ auth_date: now - 2 * 86400, user }), token), null); // старий
  assert.equal(checkInitData('', token), null);
});
