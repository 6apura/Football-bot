// 🎬 Каруселі для TikTok — у папку «тік ток проект» на цьому комп'ютері.
//
// Запуск: подвійний клік на tiktok.cmd (або npm run tiktok). Бота не запускає і в Telegram нічого
// не надсилає, тож боту на Railway не заважає. За раз — до 5 постів: два матчі, результати вчора,
// вікторина, бомбардири. Кожен пост — окрема папка з датою: картинки по порядку і підпис.

import 'dotenv/config';
import fs from 'fs';
import path from 'path';

delete process.env.API_FOOTBALL_KEY; // слайдам він не потрібен — не витрачаємо ліміт бота
const { findTikTokMatch, buildTikTok } = await import('./news.js');
const { getAllTeams } = await import('./football.js');
const { getAllMatches } = await import('./sportsdb.js');
const { buildResults, buildQuiz, buildScorers } = await import('./tiktokPosts.js');

const FOLDER = path.join(import.meta.dirname, 'тік ток проект');
const now = Date.now();
const day = (date) => new Date(date).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });

function savePost({ date = now, title, slides, caption }) {
  const folder = path.join(FOLDER, `${day(date)} ${title}`.replace(/[<>:"/\\|?*]/g, '').replace(/[. ]+$/, ''));
  fs.mkdirSync(folder, { recursive: true });
  slides.forEach((png, i) => fs.writeFileSync(path.join(folder, `${i + 1}.png`), png));
  fs.writeFileSync(path.join(folder, 'підпис.txt'), '\uFEFF' + caption.replace(/\n/g, '\r\n'));
  console.log(`✅ ${path.basename(folder)} — ${slides.length} слайдів`);
}

const matchPost = async (match) => ({
  date: match.utcDate,
  title: [match.homeTeam, match.awayTeam].map((t) => t.shortName || t.name).join(' — '),
  ...(await buildTikTok(match)),
});

let saved = 0;
// Один пост не вийшов — решту все одно робимо
async function make(label, build) {
  try {
    const post = await build();
    if (!post) return console.log(`📭 ${label}: сьогодні немає з чого робити`);
    savePost(post);
    saved++;
  } catch (error) {
    console.error(`❌ ${label}: ${error.message}`);
  }
}

console.log('⏳ Збираю дані й малюю слайди (інколи це займає кілька хвилин)...');
// Єврокубки й УПЛ вантажаться повільно (ліміт безкоштовного API): бот на сервері тримає їх у пам'яті,
// а тут треба дочекатися. Завантажене зберігається в data/, тож наступний запуск швидший.
// Команди — першими: вони зв'язують клуби двох джерел, і ID у матчах після цього вже не змінюються
await getAllTeams().catch((error) => console.log('⚠️ Список команд недоступний:', error.message));
await getAllMatches().catch((error) => console.log('⚠️ Частина турнірів недоступна:', error.message));

let first = null;
await make('Матч дня', async () => (first = await findTikTokMatch(now)) && matchPost(first));
await make('Другий матч', async () => {
  const second = first && (await findTikTokMatch(now, first.id));
  return second && matchPost(second);
});
await make('Результати вчора', () => buildResults(now));
await make('Вікторина', () => buildQuiz(now));
await make('Бомбардири', () => buildScorers(now));

console.log(saved ? `\n📁 ${FOLDER}` : '\nЖоден пост не вийшов. Спробуй ще раз за хвилину.');
process.exit(saved ? 0 : 1);
