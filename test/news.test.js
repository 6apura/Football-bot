import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRss, pickNews, hotInfo, similarTitles } from '../news.js';

const HOUR = 60 * 60 * 1000;
const now = Date.parse('2026-12-08T20:00:00Z');
const item = (title, hoursAgo = 1, extra = {}) => ({
  title,
  link: 'https://example.com/' + encodeURIComponent(title),
  time: now - hoursAgo * HOUR,
  source: 'football.ua',
  ...extra,
});

test('RSS: українські місяці, CDATA, сутності, джерело', () => {
  const xml = `<rss><channel>
    <item><title>Ярмолюк підписав контракт &amp; радіє</title><link>https://football.ua/a.html</link>
      <pubDate>Вт, 08 Гру 2026 21:00:00 +0200</pubDate><description><![CDATA[<p>Опис</p>]]></description></item>
    <item><title><![CDATA[Друга новина]]></title><link>https://sport.ua/b</link>
      <pubDate>Tue, 08 Dec 2026 22:10:00 +0200</pubDate></item>
  </channel></rss>`;
  const [a, b] = parseRss(xml, 'test');
  assert.equal(a.title, 'Ярмолюк підписав контракт & радіє');
  assert.equal(a.time, Date.parse('2026-12-08T19:00:00Z'));
  assert.equal(a.description, 'Опис');
  assert.equal(a.source, 'test');
  assert.equal(b.title, 'Друга новина');
  assert.equal(b.time, Date.parse('2026-12-08T20:10:00Z'));
});

test('Добірка: без ставок, трансляцій і старого; українці першими; максимум 3', () => {
  const items = [
    item('Ліверпуль готовий відпустити Мамардашвілі'),
    item('Арсенал — Реал: цікаві варіанти ставок'),
    item('Астон Вілла – ПСЖ. Дивитися онлайн. LIVE трансляція'),
    item('Слован – Шахтар. Прогноз на матч Ліги чемпіонів'),
    item('Стара новина про Довбика', 10),
    item('Довбик забив за Рому'),
    item('Флік проведе 50-й матч'),
    item('Субіменді повернувся до тренувань'),
    item('Мареска оцінив Барселону'),
    item('Артета — про Моурінью'),
  ];
  const picked = pickNews(items, {}, now);
  assert.equal(picked.length, 3);
  assert.equal(picked[0].title, 'Довбик забив за Рому');
  assert.ok(picked[0].ukrainian);
  for (const n of picked) assert.doesNotMatch(n.title, /ставок|онлайн|Прогноз|Стара/);
});

test('Добірка: не повторює опубліковане й ту саму новину з іншого сайту', () => {
  const items = [
    item('Ярмолюк підписав новий контракт із Брентфордом до 2033 року'),
    item('Український хавбек Ярмолюк захищатиме кольори «Брентфорда» до 2033 року', 1, { source: 'sport.ua' }),
    item('Ліверпуль готовий відпустити Мамардашвілі'),
  ];
  assert.equal(pickNews(items, {}, now).length, 2);
  const state = { seenTitles: ['Ярмолюк підписав новий контракт із Брентфордом до 2033 року'] };
  assert.deepEqual(pickNews(items, state, now).map((n) => n.title), ['Ліверпуль готовий відпустити Мамардашвілі']);
});

test('Схожі заголовки', () => {
  assert.ok(similarTitles('Ярмолюк підписав новий контракт із Брентфордом до 2033 року', 'Ярмолюк захищатиме кольори Брентфорда до 2033 року'));
  assert.ok(!similarTitles('Ярмолюк підписав новий контракт із Брентфордом', 'Ліверпуль готовий відпустити Мамардашвілі'));
});

test('Гарячі новини: лише події з українцями чи зірками', () => {
  const hot = (t) => hotInfo({ title: t });
  assert.equal(hot('Ярмолюк підписав новий контракт із Брентфордом до 2033 року')?.tag, 'КОНТРАКТ');
  assert.equal(hot('Мбаппе травмувався у матчі проти Атлетіко')?.tag, 'ТРАВМА');
  assert.equal(hot('Довбика офіційно продано до Ювентуса')?.tag, 'ТРАНСФЕР');
  assert.equal(hot('Ямаля визнали найкращим гравцем місяця')?.star, 'Yamal');
  assert.equal(hot('Шахтар звільнив головного тренера')?.tag, 'ТРЕНЕР');
  assert.equal(hot('ЗМІ: Голанд може перейти в Реал'), null, 'чутка');
  assert.equal(hot('Ярмолюк має найдовший діючий контракт серед українців'), null, 'статистика, не подія');
  assert.equal(hot('Субіменді повернувся до тренувань Арсенала після травми'), null, 'не зірка й не українець');
  assert.equal(hot('Мбаппе травмувався: варіанти ставок на матч'), null, 'ставки');
});

test('Пост-новина: заголовок, суть без сміття, цитата окремо, «читати далі» і підпис', async () => {
  const { parseArticle, storyCaption } = await import('../news.js');
  const html = `<meta property="og:image" content="/i/news/570x380/1.jpg" />
    <p>Залишилось \${ModComment.MaxLength} символів, бо це шаблон коментарів сайту</p>
    <div class="article-text">
      <p>Ярмолюк провів повний матч і допоміг Брентфорду здобути перемогу над Челсі з рахунком 2:1.</p>
      <p><a href="/x">07 грудня 2026 Інша новина, яку сайт вставив посилання всередину статті</a></p>
      <p>"Це був важкий матч, але ми показали характер і заслужено забрали три очки сьогодні.</p>
    </div>`;
  const meta = parseArticle(html, 'https://football.ua/a.html');
  assert.equal(meta.image, 'https://football.ua/i/news/570x380/1.jpg');
  assert.equal(meta.paragraphs.length, 2); // без шаблону і без «читайте також»
  const caption = storyCaption(
    { title: 'Ярмолюк допоміг Брентфорду обіграти Челсі', link: 'https://football.ua/a.html', source: 'football.ua', description: '' },
    { ...meta, signature: '⚽ <b>Третій тайм</b>' }
  );
  assert.match(caption, /^<b>Ярмолюк допоміг Брентфорду обіграти Челсі<\/b> 💪/);
  assert.match(caption, /провів повний матч/);
  assert.match(caption, /<blockquote>"Це був важкий матч.*"<\/blockquote>/);
  assert.match(caption, /ЧИТАТИ ДАЛІ<\/a>/);
  assert.match(caption, /⚽ <b>Третій тайм<\/b>$/);
  assert.doesNotMatch(caption, /ModComment|Інша новина/);
  assert.ok(caption.replace(/<[^>]+>/g, '').length <= 1024);
});
