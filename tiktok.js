// 🎬 Слайди для TikTok — у папку «тік ток проект» на цьому комп'ютері.
//
// Запуск: подвійний клік на tiktok.cmd (або npm run tiktok). Бота не запускає і в Telegram нічого
// не надсилає, тож боту на Railway не заважає. Кожен матч — окрема папка з датою: 4 картинки і підпис.

import 'dotenv/config';
import fs from 'fs';
import path from 'path';

delete process.env.API_FOOTBALL_KEY; // слайдам він не потрібен — не витрачаємо ліміт бота
const { findTikTokMatch, buildTikTok } = await import('./news.js');
const { getAllTeams } = await import('./football.js');
const { getAllMatches } = await import('./sportsdb.js');

const FOLDER = path.join(import.meta.dirname, 'тік ток проект');

try {
  console.log('⏳ Шукаю матч і малюю слайди (інколи це займає кілька хвилин)...');
  // Єврокубки й УПЛ вантажаться повільно (ліміт безкоштовного API): бот на сервері тримає їх у пам'яті,
  // а тут треба дочекатися. Завантажене зберігається в data/, тож наступний запуск швидший
  // Команди — першими: вони зв'язують клуби двох джерел, і ID у матчах після цього вже не змінюються
  await getAllTeams();
  await getAllMatches().catch((error) => console.log('⚠️ Частина турнірів недоступна:', error.message));
  const match = await findTikTokMatch();
  if (!match) {
    console.log('📭 Сьогодні й завтра матчів у наших лігах немає');
    process.exit(0);
  }
  const { slides, caption } = await buildTikTok(match);
  const day = new Date(match.utcDate).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
  const teams = [match.homeTeam, match.awayTeam].map((t) => t.shortName || t.name).join(' — ');
  const folder = path.join(FOLDER, `${day} ${teams}`.replace(/[<>:"/\\|?*]/g, '').replace(/[. ]+$/, ''));
  fs.mkdirSync(folder, { recursive: true });
  slides.forEach((png, i) => fs.writeFileSync(path.join(folder, `${i + 1}.png`), png));
  fs.writeFileSync(path.join(folder, 'підпис.txt'), '\uFEFF' + caption.replace(/\n/g, '\r\n'));
  console.log(`✅ Готово: ${folder}`);
  process.exit(0);
} catch (error) {
  console.error('❌ Не вийшло:', error.message);
  process.exit(1);
}
