// 🎬 Каруселі й відео для TikTok — у папку TIKTOK_FOLDER (за замовчуванням «тік ток проект» поруч із ботом).
//
// Запуск: подвійний клік на tiktok.cmd (або npm run tiktok). Бота не запускає і в Telegram нічого
// не надсилає, тож боту на Railway не заважає. За раз — до 5 постів: два матчі, результати вчора,
// вікторина, бомбардири, а потім до 3 відео. Кожен пост — окрема папка з датою
// у «Каруселі» або «Відео»: картинки чи відео.mp4 і підпис.

import 'dotenv/config';
import fs from 'fs';
import path from 'path';

delete process.env.API_FOOTBALL_KEY; // слайдам він не потрібен — не витрачаємо ліміт бота
const { findTikTokMatch, buildTikTok, tiktokMatchData, tiktokCaption } = await import('./news.js');
const { getAllTeams } = await import('./football.js');
const { getAllMatches } = await import('./sportsdb.js');
const { buildResults, buildQuiz, buildScorers } = await import('./tiktokPosts.js');

const FOLDER = path.resolve(import.meta.dirname, process.env.TIKTOK_FOLDER || 'тік ток проект');
const now = Date.now();
const day = (date) => new Date(date).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });

function savePost({ date = now, title, slides = [], video, caption }) {
  const folder = path.join(FOLDER, video ? 'Відео' : 'Каруселі', `${day(date)} ${title}`.replace(/[<>:"/\\|?*]/g, '').replace(/[. ]+$/, ''));
  fs.mkdirSync(folder, { recursive: true });
  slides.forEach((png, i) => fs.writeFileSync(path.join(folder, `${i + 1}.png`), png));
  if (video) fs.writeFileSync(path.join(folder, 'відео.mp4'), video);
  fs.writeFileSync(path.join(folder, 'підпис.txt'), '\uFEFF' + caption.replace(/\n/g, '\r\n'));
  console.log(`✅ ${path.basename(folder)} — ${video ? `${(video.length / 1024 / 1024).toFixed(1)} МБ` : `слайдів: ${slides.length}`}`);
}

const matchTitle = (match) => [match.homeTeam, match.awayTeam].map((t) => t.shortName || t.name).join(' — ');
const matchPost = async (match) => ({
  date: match.utcDate,
  title: matchTitle(match),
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

console.log('\n🎞 Тепер відео: кожне малюється кадр за кадром, зачекай кілька хвилин...');
await make('Відео — вікторина', () => buildQuiz(now, true));
await make('Відео — бомбардири', () => buildScorers(now, true));
await make('Відео — матч дня', async () => {
  if (!first) return null;
  const { renderMatchVideo } = await import('./tiktokVideo.js');
  return { date: first.utcDate, title: matchTitle(first), video: await renderMatchVideo(...(await tiktokMatchData(first))), caption: tiktokCaption(first) };
});

console.log(saved ? `\n📁 ${FOLDER}` : '\nЖоден пост не вийшов. Спробуй ще раз за хвилину.');
process.exit(saved ? 0 : 1);
