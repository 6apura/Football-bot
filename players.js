// 👤 Пошук гравців: картка з фото, клубом, позицією, віком і голами в сезоні.
//
// Профіль і фото — з TheSportsDB (шукає лише латиницею, тому українські імена
// транслітеруємо, а для відомих гравців є готові відповідники).
// Голи й асисти — з таблиць бомбардирів football-data (топ-ліги + Ліга чемпіонів).

import * as sdb from './sportsdb.js';
import { getScorers, findTeam, LEAGUES } from './football.js';

// Як українською зазвичай пишуть прізвище → як шукати
export const ALIASES = {
  мбаппе: 'Mbappe', мбапе: 'Mbappe', голанд: 'Haaland', холанд: 'Haaland', хааланд: 'Haaland', салах: 'Salah',
  кейн: 'Harry Kane', ямаль: 'Yamal', мессі: 'Messi', роналду: 'Cristiano Ronaldo', беллінгем: 'Bellingham',
  белінгем: 'Bellingham', вінісіус: 'Vinicius', мудрик: 'Mudryk', зінченко: 'Zinchenko', довбик: 'Dovbyk',
  лунін: 'Lunin', судаков: 'Sudakov', трубін: 'Trubin', ціганков: 'Tsygankov', забарний: 'Zabarnyi',
  міколенко: 'Mykolenko', ярмоленко: 'Yarmolenko', ванат: 'Vanat', шапаренко: 'Shaparenko', малиновський: 'Malinovskyi',
  левандовскі: 'Lewandowski', левандовський: 'Lewandowski', 'де брюйне': 'De Bruyne', мусіала: 'Musiala',
  вірц: 'Wirtz', педрі: 'Pedri', гаві: 'Gavi', рафінья: 'Raphinha', модрич: 'Modric', сака: 'Saka',
  одегор: 'Odegaard', палмер: 'Cole Palmer', фоден: 'Foden', родрі: 'Rodri', гвардіол: 'Gvardiol',
  лаутаро: 'Lautaro', дембеле: 'Dembele', кварацхелія: 'Kvaratskhelia', осімхен: 'Osimhen', гірассі: 'Guirassy',
  гекокереш: 'Gyokeres', дьокереш: 'Gyokeres', ісак: 'Isak', вальверде: 'Valverde', куртуа: 'Courtois',
  ярмолюк: 'Yarmoliuk', бондар: 'Valeriy Bondar', різник: 'Riznyk', бражко: 'Brazhko', яремчук: 'Yaremchuk',
  ребров: 'Rebrov', неймар: 'Neymar', гюлер: 'Arda Guler', вітінья: 'Vitinha',
};

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ye', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'yi',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh',
  ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'yu', я: 'ya', "'": '', '’': '', ы: 'y', э: 'e', ё: 'yo', ъ: '',
};

const transliterate = (s) => [...s.toLowerCase()].map((c) => TRANSLIT[c] ?? c).join('');

// Що шукати: готовий відповідник, інакше транслітерація (для латиниці — як є)
export function searchTermsFor(query) {
  const q = query.trim().toLowerCase();
  const terms = [];
  if (ALIASES[q]) terms.push(ALIASES[q]);
  const last = q.split(/\s+/).at(-1);
  if (ALIASES[last]) terms.push(ALIASES[last]);
  if (/[а-яіїєґ]/.test(q)) terms.push(transliterate(q));
  else terms.push(query.trim());
  return [...new Set(terms)];
}

// Шукає гравця. Повертає { player, others } або null
export async function findPlayer(query) {
  for (const term of searchTermsFor(query)) {
    if (term.length < 3) continue;
    const found = await sdb.searchPlayers(term);
    if (found.length) {
      // Повний профіль (номер, зріст, фото) — окремим запитом
      const player = (await sdb.lookupPlayer(found[0].idPlayer)) || found[0];
      return { player, others: found.slice(1, 5) };
    }
  }
  return null;
}

export async function getPlayerById(id) {
  return sdb.lookupPlayer(id);
}

// ---------- Голи в сезоні ----------

const normalize = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function samePlayer(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // "Vinicius Junior" ↔ "Vinícius Júnior", "Erling Haaland" ↔ "Erling Braut Haaland"
  const [xf, ...xr] = x.split(' ');
  const [yf, ...yr] = y.split(' ');
  return xf === yf && xr.at(-1) === yr.at(-1);
}

const STAT_LEAGUES = ['PL', 'PD', 'BL1', 'SA', 'FL1', 'CL'];

// [{ league, goals, assists, played }] — де гравець є серед бомбардирів
export async function getPlayerStats(player) {
  const names = [player.strPlayer, player.strPlayerAlternate].filter(Boolean);
  const results = await Promise.all(
    STAT_LEAGUES.map(async (code) => {
      try {
        const scorers = await getScorers(code);
        const s = scorers.find((x) => names.some((n) => samePlayer(n, x.player.name)));
        return s ? { league: LEAGUES[code].replace(/^[^\p{L}]+/u, ''), goals: s.goals, assists: s.assists ?? 0, played: s.playedMatches } : null;
      } catch {
        return null;
      }
    })
  );
  return results.filter(Boolean);
}

// Наш клуб (українська назва + емблема). Не чекаємо довше 3 с
export async function playerTeam(player) {
  if (!player.strTeam) return null;
  return Promise.race([findTeam(player.strTeam), new Promise((r) => setTimeout(() => r(null), 5000))]).catch(() => null);
}

// Позиції українською
export const POSITIONS_UA = {
  Goalkeeper: 'Воротар', 'Centre-Back': 'Центрбек', 'Left-Back': 'Лівий захисник',
  'Right-Back': 'Правий захисник', 'Defensive Midfield': 'Опорний хавбек', 'Central Midfield': 'Центр. хавбек',
  'Attacking Midfield': 'Атак. хавбек', 'Left Midfield': 'Лівий хавбек', 'Right Midfield': 'Правий хавбек',
  'Left Wing': 'Лівий вінгер', 'Right Wing': 'Правий вінгер', 'Centre-Forward': 'Центрфорвард',
  'Second Striker': 'Другий нападник', Defender: 'Захисник', Midfielder: 'Півзахисник', Forward: 'Нападник',
};

export const COUNTRIES_UA = {
  Ukraine: 'Україна', England: 'Англія', Spain: 'Іспанія', Germany: 'Німеччина', Italy: 'Італія', France: 'Франція',
  Portugal: 'Португалія', Brazil: 'Бразилія', Argentina: 'Аргентина', Netherlands: 'Нідерланди', Belgium: 'Бельгія',
  Norway: 'Норвегія', Egypt: 'Єгипет', Poland: 'Польща', Croatia: 'Хорватія', Uruguay: 'Уругвай', Georgia: 'Грузія',
  Nigeria: 'Нігерія', Sweden: 'Швеція', Denmark: 'Данія', Switzerland: 'Швейцарія', Austria: 'Австрія', Scotland: 'Шотландія',
  Wales: 'Уельс', Morocco: 'Марокко', Senegal: 'Сенегал', Japan: 'Японія', 'South Korea': 'Південна Корея', 'Korea Republic': 'Південна Корея',
  USA: 'США', 'United States': 'США', Canada: 'Канада', Turkey: 'Туреччина', Serbia: 'Сербія', Colombia: 'Колумбія',
  Hungary: 'Угорщина', Slovakia: 'Словаччина', 'Czech Republic': 'Чехія', Czechia: 'Чехія', Guinea: 'Гвінея',
  "Côte d'Ivoire": "Кот-д'Івуар", 'Ivory Coast': "Кот-д'Івуар", Cameroon: 'Камерун', Ghana: 'Гана', Algeria: 'Алжир',
};
