import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTubeFeed, findHighlight, teamMatches, awaitingHighlight } from '../highlights.js';
import { wantsHighlight } from '../news.js';

const HOUR = 60 * 60 * 1000;
const team = (id, name, nameEn, shortNameEn = nameEn) => ({ id, name, shortName: name, nameEn, shortNameEn });
const match = (code, home, away, utcDate, status = 'FINISHED') => ({ id: 1, competition: { code }, homeTeam: home, awayTeam: away, utcDate, status });
const video = (title, time) => ({ id: 'x', title, url: 'https://www.youtube.com/watch?v=x', time: Date.parse(time) });

test('Стрічка YouTube: id, назва, посилання, час', () => {
  const xml = `<feed><title>Serie A</title>
    <entry><yt:videoId>abc123</yt:videoId><title>INTER-NAPOLI 2-1 | HIGHLIGHTS &amp; GOALS</title>
      <published>2026-12-12T01:44:10+00:00</published></entry>
    <entry><yt:videoId>def</yt:videoId><title>Short</title><published>2026-12-12T02:00:00+00:00</published></entry></feed>`;
  const [a, b] = parseYouTubeFeed(xml);
  assert.deepEqual(a, { id: 'abc123', title: 'INTER-NAPOLI 2-1 | HIGHLIGHTS & GOALS', url: 'https://www.youtube.com/watch?v=abc123', time: Date.parse('2026-12-12T01:44:10Z') });
  assert.equal(b.id, 'def');
});

test('Назви команд у заголовках оглядів', () => {
  assert.ok(teamMatches(team(80, 'Алавес', 'Deportivo Alavés', 'Alavés'), 'LEVANTE UD 3 - 3 DEPORTIVO ALAVÉS | RESUMEN'));
  assert.ok(teamMatches(team(7, 'Гамбург', 'Hamburger SV', 'HSV'), 'HAMBURGER SV - SCHALKE 04 | Highlights'));
  assert.ok(teamMatches(team(5, 'Баварія', 'FC Bayern München', 'Bayern'), 'FC BAYERN MÜNCHEN - 1. FC KÖLN | Highlights'));
  assert.ok(teamMatches(team(108, 'Інтер', 'FC Internazionale Milano', 'Inter'), 'INTER-NAPOLI | HIGHLIGHTS'));
  // Службові слова не плутають команди
  assert.ok(!teamMatches(team(4, 'Боруссія Д', 'Borussia Dortmund', 'Dortmund'), 'BORUSSIA MÖNCHENGLADBACH - BAYERN | Highlights'));
  assert.ok(!teamMatches(team(86, 'Реал Мадрид', 'Real Madrid CF', 'Real Madrid'), 'REAL BETIS - SEVILLA FC | RESUMEN'));
  // «Liverpool» не сприймаємо як «live», «Udinese» не з'являється в чужому огляді
  assert.ok(!teamMatches(team(115, 'Удінезе', 'Udinese Calcio', 'Udinese'), 'LAZIO-ROMA | HIGHLIGHTS'));
});

test('Огляд саме цього матчу: обидві команди, позначка, свіжий', () => {
  const m = match('SA', team(115, 'Удінезе', 'Udinese Calcio', 'Udinese'), team(470, 'Фрозіноне', 'Frosinone Calcio', 'Frosinone'), '2026-12-11T19:45:00Z');
  const videos = [
    video('LAST MINUTE HEADER 🫨', '2026-12-12T15:00:05Z'), // шортс без назв
    video('LAZIO-ROMA 0-1 | CLASSIC HIGHLIGHTS SERIE A 2025/26', '2026-12-11T22:00:00Z'), // архів
    video('Monterisi Nets Stoppage Time Winner | UDINESE-FROSINONE | HIGHLIGHTS | Serie A 2026/27', '2026-12-11T22:37:04Z'),
  ];
  assert.equal(findHighlight(m, videos)?.title, videos[2].title);
  // Огляд минулої зустрічі тих самих команд (до стартового свистка) — не наш
  assert.equal(findHighlight({ ...m, utcDate: '2026-12-12T00:00:00Z' }, videos), null);
  // Огляд без слова Highlights (повний запис матчу) — пропускаємо
  assert.equal(findHighlight(m, [video('Udinese vs. Frosinone | Matchday 15 - Serie A', '2026-12-11T22:00:00Z')]), null);
  // Ліга без офіційного каналу з оглядами
  assert.equal(findHighlight({ ...m, competition: { code: 'PL' } }, videos), null);
  // Бундесліга 2 і трансляції не беремо
  const b = match('BL1', team(7, 'Гамбург', 'Hamburger SV', 'HSV'), team(6, 'Шальке', 'FC Schalke 04', 'Schalke'), '2026-12-11T19:30:00Z');
  assert.equal(findHighlight(b, [video('LIVE 🔴 Hamburger SV vs. FC Schalke 04 | Highlights', '2026-12-11T21:00:00Z')]), null);
  assert.ok(findHighlight(b, [video('What A Start! | HAMBURGER SV - SCHALKE 04 | Highlights | Matchday 13 – Bundesliga', '2026-12-11T21:41:00Z')]));
});

test('Які матчі чекають на огляд', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  const real = team(86, 'Реал Мадрид', 'Real Madrid CF');
  const betis = team(90, 'Бетіс', 'Real Betis');
  const sevilla = team(559, 'Севілья', 'Sevilla FC');
  const m = match('PD', real, betis, '2026-12-11T20:00:00Z');
  assert.ok(awaitingHighlight(m, now));
  assert.ok(!awaitingHighlight({ ...m, status: 'IN_PLAY' }, now));
  assert.ok(!awaitingHighlight({ ...m, utcDate: '2026-12-10T20:00:00Z' }, now)); // надто давно
  assert.ok(!awaitingHighlight({ ...m, competition: { code: 'PL' } }, now));
  assert.ok(wantsHighlight(m, null)); // великий клуб
  const small = match('PD', betis, sevilla, '2026-12-11T20:00:00Z');
  assert.ok(!wantsHighlight(small, null));
  assert.ok(wantsHighlight(small, 1)); // але «Матч дня» — так
});
