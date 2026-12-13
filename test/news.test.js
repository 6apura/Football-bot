import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRss, pickNews, hotInfo, similarTitles, isFootball } from '../news.js';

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

test('Пост-новина: заголовок, суть без сміття, цитата окремо, джерело і підпис', async () => {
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
  assert.match(caption, /джерело: <a href="https:\/\/football\.ua\/a\.html">football\.ua<\/a>/);
  assert.match(caption, /⚽ <b>Третій тайм<\/b>$/);
  assert.doesNotMatch(caption, /ModComment|Інша новина/);
  assert.ok(caption.replace(/<[^>]+>/g, '').length <= 1024);
});

test('Добірка: європейські й українські новини чергуються', () => {
  const items = [
    item('Довбик забив за Рому'),
    item('Суркіс підпише контракт з тренером'),
    item('Мбаппе перевершив досягнення Мессі', 2),
    item('Канте став найстаршим гравцем Фенербахче', 1),
  ];
  assert.equal(pickNews(items, { lastNewsUa: true }, now)[0].title, 'Мбаппе перевершив досягнення Мессі'); // зірка важливіша
  assert.equal(pickNews(items, { lastNewsUa: false }, now)[0].ukrainian, true);
  // Європейських немає — не мовчимо
  assert.equal(pickNews(items.slice(0, 1), { lastNewsUa: true }, now)[0].title, 'Довбик забив за Рому');
});

test('Нові джерела: фото з media:content, інші види спорту відсіюємо', () => {
  const [n] = parseRss(`<item><media:content height="675" url="https://football24.ua/1.jpg?a=1&amp;w=1200" width="1200"></media:content>
    <title>Мбаппе забив (ВІДЕО)</title><link>https://football24.ua/news/x</link></item>`);
  assert.equal(n.image, 'https://football24.ua/1.jpg?a=1&w=1200');
  assert.equal(n.title, 'Мбаппе забив');
  assert.ok(isFootball(n));
  assert.ok(!isFootball({ title: 'Будь-що', link: 'https://football24.ua/sport/news/y' }));
  assert.ok(!isFootball({ title: 'Ф’юрі та Джошуа поб’ються', link: 'https://sportarena.com/z' }));
});

test('RSS: без хвоста WordPress «The post … appeared first»', () => {
  const [n] = parseRss('<item><title>А</title><link>https://sportarena.ua/a</link><description><![CDATA[<p>Суть новини.</p><p>The post <a href="x">А</a> appeared first on Sportarena.ua.</p>]]></description></item>');
  assert.equal(n.description, 'Суть новини.');
});

test('Стаття football24: без табло матчу й підпису фотографа', async () => {
  const { parseArticle } = await import('../news.js');
  const { paragraphs } = parseArticle(`<p>Арсенал 2 - 4 Заверш. Реал Мадрид Едегор 13’ Мбаппе 2’, 19’ Огляд матчу Реал переграв Арсенал у результативному виїзному матчі – дубль забив Мбаппе.</p>
    <p>Кіліан Мбаппе та Габріел у матчі Ліги чемпіонів / Photo by Adrian DENNIS / AFP via Getty Images</p>`);
  assert.deepEqual(paragraphs, ['Реал переграв Арсенал у результативному виїзному матчі – дубль забив Мбаппе.']);
});

test('Заголовок: без «ФОТО.», прізвища не великими, абревіатури цілі', async () => {
  const { cleanTitle } = await import('../news.js');
  assert.equal(cleanTitle('ФОТО. Кров та заміна: гравець отримав травму'), 'Кров та заміна: гравець отримав травму');
  assert.equal(cleanTitle('Олег ФЕДОРЧУК: «У Шахтаря не більше 20%»'), 'Олег Федорчук: «У Шахтаря не більше 20%»');
  assert.equal(cleanTitle('Тьєррі АНРІ-СМІТ розніс Арсенал'), 'Тьєррі Анрі-Сміт розніс Арсенал');
  assert.equal(cleanTitle('Президент УЄФА зробив заяву про ПСЖ'), 'Президент УЄФА зробив заяву про ПСЖ');
});

test('Змістовність і картка автора', async () => {
  const { isRich, parseArticle } = await import('../news.js');
  assert.ok(!isRich({ image: 'x', description: 'Одне речення' }, {}));
  assert.ok(isRich({ image: 'x' }, { paragraphs: ['а'.repeat(200)] }));
  assert.ok(!isRich({}, { paragraphs: ['а'.repeat(200)] }), 'без фото');
  const { paragraphs } = parseArticle('<p>Анастасія Прокопчук Журналістка Всі інсайди про зірок збірної України.</p><p>Журналіст Ніколо Скіра повідомив, що форвард продовжить контракт із клубом.</p>');
  assert.equal(paragraphs.length, 1);
  assert.match(paragraphs[0], /^Журналіст Ніколо/);
});

test('Романо: розбір каналу, відбір і переказ', async () => {
  const { parseChannel, isEvent, retell } = await import('../romano.js');
  const { pickRomano, storyCaption } = await import('../news.js');
  const block = (id, text) =>
    `<div class="tgme_widget_message_wrap"><div data-post="FabrizioRomanoTG/${id}"><i class="link_preview_image" style="background-image:url('https://cdn4.telesco.pe/file/${id}.jpg')"></i><div class="tgme_widget_message_text js">${text} <a href="x">https://t.co/abc</a><br/> — Fabrizio Romano (@FabrizioRomano)<br/> Dec 10, 2026</div><time datetime="2026-12-10T1${id}:00:00+00:00"></time></div></div>`;
  const posts = parseChannel(
    block(1, 'Official, confirmed. Unai Emery signs new long term deal at Aston Villa&#33;') +
      block(2, 'Jude Bellingham: &quot;I will sign one day&quot;') + block(3, 'RT @GoldCup: official venues') + block(4, 'X agrees new contract') + block(5, 'New YouTube Video Uploaded, deal')
  );
  assert.equal(posts[0].text, 'Official, confirmed. Unai Emery signs new long term deal at Aston Villa!');
  assert.equal(posts[0].link, 'https://t.me/FabrizioRomanoTG/1');
  assert.equal(posts[0].image, 'https://cdn4.telesco.pe/file/1.jpg');
  assert.deepEqual(posts.filter(isEvent).map((p) => p.id), [1, 4]);
  // Змістовні цитати (трансферне вікно, травма) беремо, емоції після матчу — ні
  const q = (text) => isEvent({ text });
  assert.ok(q('🚨 Roberto De Zerbi: “In January we have to be smart. If we find a good solution, we have to sign”'));
  assert.ok(q('🤕 Xabi Alonso on Emegha’s injury: “We need to wait for the tests, but we really feel for him”'));
  assert.ok(!q('🔵🔴 Hansi Flick: “Scoring ten goals would have been fine, but yes, we’re proud of the deal we showed”'));
  assert.ok(!q('Buy ads: telega.io — Saka returns to training'));
  const now = Date.parse('2026-12-10T14:30:00Z');
  assert.deepEqual(pickRomano(posts.filter(isEvent), [], now, 4 * 3600e3).map((p) => p.id), [1, 4]); // офіційне — першим
  assert.deepEqual(pickRomano(posts.filter(isEvent), [4], now).map((p) => p.id), []); // 1 — застара, 4 — вже була
  // Романо завжди перед Орнстейном, навіть якщо в того свіжіше й «official»
  const mix = [
    { id: 7, key: 'david_ornstein/7', main: false, text: 'Official: Lloris retires', time: now - 60e3 },
    { id: 8, key: 'fabrizioromanotg/8', main: true, text: 'X agrees new contract', time: now - 3600e3 },
  ];
  assert.deepEqual(pickRomano(mix, [], now).map((p) => p.id), [8, 7]);

  let request;
  const fake = (answer, stop_reason = 'end_turn') => ({
    beta: { messages: { create: async (r) => ((request = r), { stop_reason, model: 'm', usage: {}, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(answer) }] }) } },
  });
  const story = { publish: true, tag: 'КОНТРАКТ', title: 'Емері продовжив контракт з «Астон Віллою».', text: 'Нова угода діє до 2031 року.', player: '' };
  assert.equal((await retell(posts[0], ['Стара новина'], fake(story))).title, 'Емері продовжив контракт з «Астон Віллою»');
  assert.match(request.messages[0].content, /Стара новина[\s\S]*Unai Emery/);
  assert.equal(await retell(posts[0], [], fake({ ...story, publish: false })), null);
  assert.equal(await retell(posts[0], [], fake(story, 'refusal')), null);

  const caption = storyCaption({ title: story.title, description: story.text, link: posts[0].link, source: 'Фабріціо Романо', credit: 'За даними' }, { hot: { tag: 'КОНТРАКТ' } });
  assert.match(caption, /За даними: <a href="https:\/\/t\.me\/FabrizioRomanoTG\/1">Фабріціо Романо<\/a>/);
  assert.match(caption, /до 2031 року/);
});

test('Новини: літери з наголосами в RSS', () => {
  const item = (t) => `<item><title>${t}</title><link>https://a.b/1</link></item>`;
  assert.equal(parseRss(item('Вечір Solid&amp;agrave;ria, Fern&aacute;ndez'))[0].title, 'Вечір Solidària, Fernández');
});

test('Повтори новин за змістом', async () => {
  const { findRepeats } = await import('../repeats.js');
  const { withoutRepeats } = await import('../news.js');
  const items = [{ title: 'Гомес і Мбаппе — в команді тижня ЛЧ', link: 'a' }, { title: 'Кейн травмувався', link: 'b' }];
  const published = ['Лідер Шахтаря у символічній збірній туру ЛЧ'];
  let request;
  const api = (repeats, stop_reason = 'end_turn') => ({
    beta: { messages: { create: async (r) => ((request = r), { stop_reason, model: 'm', content: [{ type: 'text', text: JSON.stringify({ repeats }) }] }) } },
  });
  // Неіснуючі номери ігноруємо
  const found = await findRepeats(items, published, api([{ candidate: 1, published: 1 }, { candidate: 2, published: 9 }, { candidate: 7, published: 1 }]));
  assert.deepEqual(found.map((n) => n.link), ['a']);
  assert.match(request.messages[0].content, /1\. Лідер Шахтаря[\s\S]*2\. Кейн/);
  assert.deepEqual(await findRepeats(items, published, api([], 'refusal')), []);

  const state = { seenTitles: published, seenNews: ['old'] };
  assert.deepEqual((await withoutRepeats(items, state, async () => [items[0]])).map((n) => n.link), ['b']);
  assert.deepEqual(state.seenNews, ['a', 'old']); // повтор більше не розглядаємо
  const failing = async () => { throw new Error('немає балансу'); };
  assert.equal((await withoutRepeats(items, state, failing)).length, 2); // збій не зупиняє новини
});

test('Докладний переказ: вигадані числа й цитати відкидаємо', async () => {
  const { writeStory } = await import('../story.js');
  const { detailedCaption, storyCaption, parseArticle } = await import('../news.js');
  const api = (answer, stop_reason = 'end_turn') => ({
    beta: { messages: { create: async () => ({ stop_reason, model: 'm', content: [{ type: 'text', text: JSON.stringify(answer) }] }) } },
  });
  const item = { title: 'Екс-форвард Динамо вразив', link: 'https://football.ua/a', source: 'football.ua', description: '' };
  const meta = { paragraphs: ['Роман Яремчук віддав асист на 48-й хвилині матчу з Целє, який завершився з рахунком 1:1 у Лізі Європи.', '"Ми показали характер і заслужили на це очко", — сказав Яремчук після фінального свистка.'] };
  const answer = {
    title: 'Яремчук асистом врятував Олімпіакос від поразки.', lead: 'Матч із Целє завершився 1:1.',
    facts: ['▪️ Асист — на 48-й хвилині', 'Це його 17-й асист за сезон'], quote: '«Ми показали характер і заслужили на це очко»', quote_author: 'Роман Яремчук',
  };
  const story = await writeStory(item, meta, api(answer));
  assert.equal(story.title, 'Яремчук асистом врятував Олімпіакос від поразки');
  assert.deepEqual(story.facts, ['Асист — на 48-й хвилині']); // числа 17 у статті немає
  assert.equal(story.quote, 'Ми показали характер і заслужили на це очко');
  assert.equal((await writeStory(item, meta, api({ ...answer, quote: 'Я такого ніколи не казав журналістам' }))).quote, '');
  assert.equal(await writeStory(item, meta, api({ ...answer, lead: 'Рахунок 5:0.' })), null);
  assert.equal(await writeStory(item, {}, api(answer)), null); // лише заголовок

  const caption = detailedCaption(item, story, { signature: '@x' });
  assert.match(caption, /▪️ Асист — на 48-й[\s\S]*<blockquote>«Ми показали[\s\S]*— Роман Яремчук<\/blockquote>[\s\S]*football\.ua<\/a>/);
  const long = { ...story, lead: 'Речення про матч. '.repeat(60), facts: Array(5).fill('ф'.repeat(110)), quote: 'ц'.repeat(220) };
  assert.ok(detailedCaption(item, long, { signature: '@x' }).replace(/<[^>]+>/g, '').length <= 1024);

  // Без Claude: російський текст і бічну стрічку не публікуємо
  assert.doesNotMatch(storyCaption(item, { paragraphs: ['Клуб сделал уверенный шаг к плей-офф, разгромив соперника со счётом 4:1 в гостях.'] }), /сделал/);
  assert.equal(parseArticle("<p>БОКС Ф'юрі виявився важчим за суперника на вісім кілограмів на зважуванні</p>").paragraphs.length, 0);
});

test('Інші види спорту й огляди дня в канал не беремо', async () => {
  const { isFootball, chooseStory } = await import('../news.js');
  const ok = (title, description = '') => isFootball({ title, description, link: 'https://x.ua/1' });
  // Справжні заголовки 11.12.2026
  assert.equal(ok('21-річний узбек — новий чемпіон світу з шахів'), false);
  assert.equal(ok('У Формулі-1 запланували чергову технічну революцію'), false);
  assert.equal(ok('Головне за день: бенефіс Марлона, тріумф Мбаппе, рекорд Холанда та інші новини'), false);
  assert.equal(ok('Асист Яремчука, жеребкування юніорських ЧЄ', 'Головні новини за 10 грудня на Sport.ua'), false);
  // Схожі слова, але це футбол
  for (const title of ['Шахтар хоче 100 мільйонів за двох зірок', 'Євген Шахов завершив кар\'єру', 'Нурі Шахін очолив клуб', 'Головне — перемога: Туран про матч', 'Головний тренер Арсенала про Сака']) {
    assert.equal(ok(title), true, title);
  }
  // Шахи видно лише з переказу — беремо наступну новину
  const [a, b] = [{ title: 'Узбек здивував світ', link: 'a' }, { title: 'Кейн забив', link: 'b' }];
  const stories = { a: { title: 'Сіндаров став чемпіоном світу з шахів', lead: 'Л' }, b: { title: 'Кейн оформив дубль', lead: 'Л' } };
  const state = { seenTitles: [], seenNews: [] };
  const chosen = await chooseStory([a, b], state, { ai: true, pick: async ([item]) => ({ item, meta: {} }), write: async (i) => stories[i.link], find: async () => [] });
  assert.equal(chosen.item.link, 'b');
  assert.deepEqual(state.seenNews, ['a']);
});

test('Повтор, який видно лише після переказу', async () => {
  const { chooseStory } = await import('../news.js');
  const vague = { title: 'Екс-ціль Динамо знайшла роботу', link: 'a' };
  const other = { title: 'Кейн забив', link: 'b' };
  const stories = {
    a: { title: 'Роберто Мартінес очолить збірну Катару', lead: 'Л' }, // справжній випадок 10.12.2026
    b: { title: 'Гаррі Кейн оформив дубль у матчі з Лейпцигом', lead: 'Л' },
  };
  const options = { ai: true, pick: async ([item]) => ({ item, meta: {} }), write: async (item) => stories[item.link], find: async () => [] };
  const state = () => ({ seenTitles: ['Роберто Мартінес усно погодився очолити збірну Катару'], seenNews: [] });
  const s = state();
  assert.equal((await chooseStory([vague, other], s, options)).item.link, 'b');
  assert.deepEqual(s.seenNews, ['a']);
  // Слова інші, але Claude впізнав подію
  assert.equal(await chooseStory([other], state(), { ...options, find: async (items) => items }), null);
  // Переказ не вийшов — новина все одно виходить
  assert.equal((await chooseStory([other], state(), { ...options, write: async () => null })).story, null);
});
