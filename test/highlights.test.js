import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTubeFeed, findHighlight, teamMatches, awaitingHighlight, hookOf } from '../highlights.js';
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
  const late = Date.parse('2026-12-12T12:00:00Z');
  assert.equal(findHighlight(m, { SA: videos }, late)?.title, videos[2].title);
  // Огляд минулої зустрічі тих самих команд (до стартового свистка) — не наш
  assert.equal(findHighlight({ ...m, utcDate: '2026-12-12T00:00:00Z' }, { SA: videos }, late), null);
  // Огляд без слова Highlights (повний запис матчу) — пропускаємо
  assert.equal(findHighlight(m, { SA: [video('Udinese vs. Frosinone | Matchday 15 - Serie A', '2026-12-11T22:00:00Z')] }, late), null);
  // Ліга без офіційного каналу з оглядами
  assert.equal(findHighlight({ ...m, competition: { code: 'PL' } }, { SA: videos }, late), null); // у АПЛ немає стрічки Серії A
  // Бундесліга 2 і трансляції не беремо
  const b = match('BL1', team(7, 'Гамбург', 'Hamburger SV', 'HSV'), team(6, 'Шальке', 'FC Schalke 04', 'Schalke'), '2026-12-11T19:30:00Z');
  assert.equal(findHighlight(b, { BL1: [video('LIVE 🔴 Hamburger SV vs. FC Schalke 04 | Highlights', '2026-12-11T21:00:00Z')] }, late), null);
  assert.ok(findHighlight(b, { BL1: [video('What A Start! | HAMBURGER SV - SCHALKE 04 | Highlights | Matchday 13 – Bundesliga', '2026-12-11T21:41:00Z')] }, late));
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
  assert.ok(wantsHighlight(m, null)); // великий клуб
  const small = match('PD', betis, sevilla, '2026-12-11T20:00:00Z');
  assert.ok(!wantsHighlight(small, null));
  assert.ok(wantsHighlight(small, 1)); // але «Матч дня» — так
});

test('Пара оглядів: світовий у пості + українське посилання (MEGOGO лише для України)', () => {
  const m = match('PD', team(94, 'Вільярреал', 'Villarreal CF', 'Villarreal'), team(87, 'Райо Вальєкано', 'Rayo Vallecano de Madrid', 'Rayo Vallecano'), '2026-12-12T15:15:00Z');
  const megogo = [
    video('ПСЖ — Париж | 2 тайм | Чемпіонат Франції | Ліга 1 | Посилання на трансляцію 👇 | Аудіотрансляція', '2026-12-12T17:00:00Z'),
    video('Вільярреал — Райо Вальєкано | Перший гол | 16 тур | Футбол | Ла ліга', '2026-12-12T15:40:00Z'),
    video('Вільярреал — Райо Вальєкано | Битва характерів | Огляд матчу | 16 тур | Футбол | Ла ліга', '2026-12-12T17:18:56Z'),
  ];
  const official = [video('VILLARREAL CF 2 - 1 RAYO VALLECANO | RESUMEN LALIGA EA SPORTS', '2026-12-12T17:30:00Z')];
  const soon = Date.parse('2026-12-12T17:40:00Z');
  const pair = findHighlight(m, { megogo, PD: official }, soon);
  assert.equal(pair.title, megogo[2].title); // головний — український
  assert.equal(pair.ukrainian, true);
  assert.equal(pair.hook, 'Битва характерів');
  assert.equal(pair.worldUrl, official[0].url); // запасний — для тих, хто за кордоном
  // Є лише одна половина пари: перші 4 години чекаємо другу, потім постимо, що є
  assert.equal(findHighlight(m, { megogo: [], PD: official }, soon), null);
  assert.equal(findHighlight(m, { megogo, PD: [] }, soon), null);
  const uaOnly = findHighlight(m, { megogo, PD: [] }, Date.parse('2026-12-12T19:30:00Z'));
  assert.equal(uaOnly.title, megogo[2].title);
  assert.equal(uaOnly.uaOnly, true);
  const later = findHighlight(m, { megogo: [], PD: official }, Date.parse('2026-12-12T19:30:00Z'));
  assert.equal(later.title, official[0].title);
  assert.equal(later.ukrainian, false);
  // Російськомовний дубль і огляд туру не беремо; АПЛ і ЛЧ — лише з MEGOGO
  const ars = match('CL', team(57, 'Арсенал', 'Arsenal FC', 'Arsenal'), team(86, 'Реал Мадрид', 'Real Madrid CF', 'Real Madrid'), '2026-12-09T20:00:00Z');
  const t = Date.parse('2026-12-09T23:00:00Z');
  assert.equal(findHighlight(ars, { megogo: [video('Арсенал — Реал Мадрид | Обзор матча | Лига чемпионов', '2026-12-09T22:10:00Z')] }, t), null);
  assert.ok(findHighlight(ars, { megogo: [video('Арсенал — Реал Мадрид | Шалений перший тайм | Огляд матчу | Ліга чемпіонів', '2026-12-09T22:10:00Z')] }, t));
  // «Ман Сіті» не плутаємо з «Ман Юнайтед», «Реал Мадрид» — з «Реал Бетіс»
  assert.ok(!teamMatches(team(65, 'Ман Сіті', 'Manchester City FC', 'Man City'), 'Ман Юнайтед — Челсі | Огляд матчу'));
  assert.ok(!teamMatches(team(86, 'Реал Мадрид', 'Real Madrid CF', 'Real Madrid'), 'Реал Бетіс — Севілья | Огляд матчу'));
  assert.ok(teamMatches({ ...team(65, 'Манчестер Сіті', 'Manchester City FC', 'Man City'), shortName: 'Ман Сіті' }, 'Манчестер Сіті — Челсі | Огляд матчу'));
});

test('Підзаголовок українського огляду', () => {
  assert.equal(hookOf('Жил Вісенте — Спортінг | Хет-трик Саласара | Огляд матчу | 14 тур | Футбол'), 'Хет-трик Саласара');
  assert.equal(hookOf('Гавр — Ле-Ман | Огляд матчу | 14 тур | Футбол | Чемпіонат Франції'), '');
});
