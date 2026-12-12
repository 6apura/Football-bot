import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setMeta, getMeta } from '../db.js';

const today = new Date().toISOString().slice(0, 10);

test('Ліміт API-Football: лічильник переживає перезапуск і звіряється з API', async () => {
  // «До перезапуску» бот уже витратив 95 запитів
  setMeta('apiFootballUsage', { day: today, count: 95 });
  process.env.API_FOOTBALL_KEY = 'test';
  const { budgetLeft, recentLiveFixtures, isLimitError } = await import('../lineups.js');
  assert.equal(budgetLeft(), 5);

  const realFetch = globalThis.fetch;

  // Старий день — рахуємо з нуля
  setMeta('apiFootballUsage', { day: '2000-01-01', count: 100 });
  const fresh = await import('../lineups.js?fresh=1');
  assert.equal(fresh.budgetLeft(), 100);

  // API відповів «ліміт вичерпано»: бюджет 0, і це не збій для сповіщення власнику
  globalThis.fetch = async () => new Response(JSON.stringify({ errors: { requests: 'You have reached the request limit for the day' }, response: [] }));
  try {
    const other = await import('../lineups.js?fresh=2');
    setMeta('apiFootballUsage', { day: today, count: 0 });
    const error = await other.getLiveFixtures().catch((e) => e);
    assert.ok(other.isLimitError(error));
    assert.equal(other.budgetLeft(), 0);
    assert.equal(getMeta('apiFootballUsage').count, 100);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(isLimitError(new Error('Ліміт запитів на склади вичерпано на сьогодні (100/день). Спробуй завтра.')));
  assert.equal(typeof recentLiveFixtures, 'function');
});

test('Ліміт API-Football: залишок із заголовка відповіді', async () => {
  setMeta('apiFootballUsage', { day: today, count: 0 });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ errors: [], response: [] }), { headers: { 'x-ratelimit-requests-remaining': '30' } });
  try {
    const m = await import('../lineups.js?fresh=3');
    await m.getLiveFixtures();
    assert.equal(m.budgetLeft(), 30);
    assert.equal(getMeta('apiFootballUsage').count, 70);
  } finally {
    globalThis.fetch = realFetch;
  }
});
