// 🎬 Короткі відео для TikTok (1080×1920, 30 к/с, без звуку — музику додають у TikTok).
//
// Відео — це список сцен { seconds, draw(t) }: draw повертає SVG-вміст для моменту t (секунди від
// початку сцени). Кожен кадр малює resvg, як і картки, а в MP4 їх збирає h264-mp4-encoder (WebAssembly).
// Пакет потрібен лише на комп'ютері (devDependencies), бот на сервері цей файл не використовує.

import { tiktokKit } from './cards.js';

const { C, FORM, TW, TH, TX, text, crest, loadCrest, teamName, bigName, placeLabel, slideTitle, slide, callToAction, toPixels } = tiktokKit;
const FPS = 30;

// ---------- Анімація ----------

const clamp = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => 1 - (1 - clamp(x)) ** 3; // швидко на початку, плавно в кінці
const pop = (x) => { const p = clamp(x) - 1; return 1 + 2.7 * p ** 3 + 1.7 * p ** 2; }; // з легким «відскоком»
const progress = (t, start, length = 0.4) => clamp((t - start) / length);
const n = (x) => Number(x.toFixed(2));

const fade = (opacity, body) => (opacity <= 0 ? '' : opacity >= 1 ? body : `<g opacity="${n(opacity)}">${body}</g>`);
const move = (dx, dy, body) => (Math.abs(dx) + Math.abs(dy) < 0.5 ? body : `<g transform="translate(${n(dx)} ${n(dy)})">${body}</g>`);
const zoom = (scale, x, y, body) =>
  Math.abs(scale - 1) < 0.002 ? body : scale <= 0.01 ? '' : `<g transform="translate(${x} ${y}) scale(${n(scale)}) translate(${-x} ${-y})">${body}</g>`;
// З'являється знизу / «вистрибує»
const rise = (t, start, body) => fade(progress(t, start), move(0, 60 * (1 - ease(progress(t, start))), body));
const bounce = (t, start, x, y, body) => fade(progress(t, start, 0.15), zoom(pop(progress(t, start, 0.45)), x, y, body));

// ---------- Збірка MP4 ----------

async function encode(scenes) {
  let createH264MP4Encoder;
  try {
    ({ createH264MP4Encoder } = (await import('h264-mp4-encoder')).default);
  } catch {
    throw new Error('не встановлено пакет для відео — виконай у папці проекту: npm install');
  }
  const encoder = await createH264MP4Encoder();
  try {
    Object.assign(encoder, { width: TW, height: TH, frameRate: FPS, quantizationParameter: 20, speed: 6, groupOfPictures: 30 });
    encoder.initialize();
    let lastSvg = null;
    let pixels = null;
    for (const [i, scene] of scenes.entries()) {
      const frames = Math.round(scene.seconds * FPS);
      for (let f = 0; f < frames; f++) {
        const t = f / FPS;
        // М'яко зникає наприкінці сцени (крім останньої)
        const out = i === scenes.length - 1 ? 1 : clamp((scene.seconds - t) / 0.2);
        const svg = slide(0, 0, fade(out, scene.draw(t)));
        if (svg !== lastSvg) [lastSvg, pixels] = [svg, await toPixels(svg)]; // нерухомі кадри не перемальовуємо
        encoder.addFrameRgba(pixels);
      }
    }
    encoder.finalize();
    return Buffer.from(encoder.FS.readFile(encoder.outputFilename));
  } finally {
    encoder.delete();
  }
}

const ending = (title, question, lines, channel) => {
  const body = callToAction(title, question, lines, channel);
  return { seconds: 3, draw: (t) => rise(t, 0, body) };
};

// ---------- Вікторина ----------

export async function renderQuizVideo({ teams, channel }) {
  const crests = await Promise.all(teams.map((t) => loadCrest(t.crest)));
  if (crests.some((c) => !c)) throw new Error('не завантажилась емблема для вікторини');
  const [QUESTION, REVEAL, SIZE, Y] = [3.6, 1.6, 430, 780];
  const badge = (uri, blur, scale = 1) =>
    `<circle cx="${TX}" cy="${Y}" r="330" fill="#eef5f0"/>` +
    (blur > 0.5 ? `<defs><filter id="blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${n(blur)}"/></filter></defs>` : '') +
    zoom(scale, TX, Y, `<g${blur > 0.5 ? ' filter="url(#blur)"' : ''}><image href="${uri}" x="${TX - SIZE / 2}" y="${Y - SIZE / 2}" width="${SIZE}" height="${SIZE}" preserveAspectRatio="xMidYMid meet"/></g>`);
  const round = (team, i) => ({
    seconds: QUESTION + REVEAL,
    draw(t) {
      const revealed = t - QUESTION;
      const head = slideTitle(`${i + 1} З ${teams.length}`);
      if (revealed >= 0)
        return head + badge(crests[i], 0, 1.12 - 0.12 * ease(revealed / 0.35)) + bounce(revealed, 0, TX, 1250, bigName(TX, 1250, team, 840, 110));
      // Відлік 3-2-1: розмиття спадає, але до кінця не зникає
      const step = QUESTION / 3;
      const digit = 3 - Math.floor(t / step);
      const inStep = t % step;
      return (
        head + badge(crests[i], 48 - 34 * (t / QUESTION)) +
        text(TX, 1225, 'ЩО ЦЕ ЗА КЛУБ?', { size: 72, weight: 800 }) +
        zoom(1 + 0.5 * (1 - ease(inStep / 0.35)), TX, 1325, text(TX, 1370, String(digit), { size: 120, weight: 800, color: C.gold }))
      );
    },
  });
  const intro = {
    seconds: 2,
    draw: (t) =>
      slideTitle('ВІКТОРИНА') +
      zoom(1 + 0.04 * Math.sin(t * 6), TX, 680, `<circle cx="${TX}" cy="680" r="220" fill="${C.panel}" stroke="${C.gold}" stroke-width="8"/>` + text(TX, 790, '?', { size: 310, weight: 800, color: C.gold })) +
      text(TX, 1060, 'ВГАДАЙ КЛУБ', { size: 100, weight: 800 }) +
      rise(t, 0.3, text(TX, 1150, 'поки емблема розмита', { size: 50, weight: 700 })) +
      rise(t, 0.6, text(TX, 1290, 'У тебе 3 секунди', { size: 44, weight: 800, color: C.gold })),
  };
  return encode([intro, ...teams.map(round), ending('ТВІЙ РЕЗУЛЬТАТ', ['Скільки', `з ${teams.length} вгадав?`], ['Футбол щодня:', 'новини й прогнози'], channel)]);
}

// ---------- Бомбардири: від п'ятого до першого ----------

export async function renderScorersVideo({ scorers, league, dateLabel, channel }) {
  const crests = await Promise.all(scorers.map((s) => loadCrest(s.team.crest)));
  const size = (s, width, max) => Math.min(max, Math.floor(width / (s.length * 0.64)));
  const STEP = 1.3;
  const row = (s, i) => {
    const y = 420 + i * 170;
    const hidden = i === 0;
    const label = hidden ? '? ? ?' : s.player.name;
    return (
      `<rect x="50" y="${y}" width="900" height="148" rx="28" fill="${C.panel}"${hidden ? ` stroke="${C.gold}" stroke-width="4"` : ''}/>` +
      text(105, y + 92, String(i + 1), { size: 54, weight: 800, color: C.gold }) +
      (hidden ? '' : crest(205, y + 74, 86, crests[i], s.team) + text(280, y + 112, teamName(s.team), { size: 28, weight: 700, color: C.muted, anchor: 'start' })) +
      text(hidden ? 170 : 280, y + (hidden ? 92 : 66), label, { size: size(label, 480, 42), weight: 800, anchor: 'start' }) +
      text(870, y + 94, hidden ? '?' : String(s.goals), { size: 64, weight: 800, color: C.gold })
    );
  };
  const intro = {
    seconds: 2,
    draw: (t) =>
      slideTitle('ТОП-5') + text(TX, 410, league, { size: 38, weight: 700, color: C.muted, maxWidth: 800 }) +
      zoom(1 + 0.04 * Math.sin(t * 6), TX, 700, `<circle cx="${TX}" cy="700" r="210" fill="${C.panel}" stroke="${C.gold}" stroke-width="8"/>` + text(TX, 780, '№1', { size: 210, weight: 800, color: C.gold })) +
      text(TX, 1100, 'ХТО НАЙКРАЩИЙ', { size: 88, weight: 800 }) + text(TX, 1205, 'БОМБАРДИР?', { size: 88, weight: 800 }) +
      rise(t, 0.4, text(TX, 1325, dateLabel, { size: 38, weight: 700, color: C.gold })),
  };
  const list = {
    seconds: STEP * 4 + 2,
    draw: (t) =>
      slideTitle('ХТО ПЕРШИЙ?') +
      scorers.map((s, i) => {
        const start = (4 - i) * STEP;
        const shake = i === 0 && t > start + 0.5 ? 8 * Math.sin((t - start) * 22) : 0; // перше місце «тремтить»
        return fade(progress(t, start, 0.25), move((1 - ease(progress(t, start))) * 500 + shake, 0, row(s, i)));
      }).join('') +
      text(TX, 1320, 'За рівної кількості голів — за асистами', { size: 26, weight: 500, color: C.muted }),
  };
  const top = scorers[0];
  const stats = [['голів', top.goals], ['матчів', top.playedMatches]].filter(([, v]) => v != null);
  const winner = {
    seconds: 3.4,
    draw: (t) =>
      slideTitle('НОМЕР ОДИН') + bounce(t, 0, TX, 640, crest(TX, 640, 330, crests[0], top.team)) +
      rise(t, 0.3, text(TX, 975, top.player.name, { size: size(top.player.name, 860, 88), weight: 800 }) + text(TX, 1045, teamName(top.team), { size: 42, weight: 700, color: C.muted })) +
      stats.map(([label, value], i) => {
        const x = stats.length === 1 ? TX : 285 + i * 430;
        const count = Math.round(value * ease(progress(t, 0.6, 1))); // лічильник від нуля
        return rise(t, 0.5, `<rect x="${x - 195}" y="1110" width="390" height="250" rx="32" fill="${C.panel}"/>` +
          text(x, 1260, String(count), { size: 130, weight: 800, color: i ? C.white : C.gold }) + text(x, 1325, label, { size: 36, weight: 700, color: C.muted }));
      }).join(''),
  };
  return encode([intro, list, winner, ending('ТВІЙ ПРОГНОЗ', ['Хто буде першим', 'у кінці сезону?'], ['Голи й таблиці', 'щодня'], channel)]);
}

// ---------- Матч дня ----------

export async function renderMatchVideo({ teamA, teamB, statsA, statsB, posA, posB, prediction: p }, { league, when, channel }) {
  const [a, b] = await Promise.all([loadCrest(teamA.crest), loadCrest(teamB.crest)]);
  const [LX, RX] = [270, 730];
  const head = (x, y, s, uri, team) => crest(x, y, s, uri, team) + bigName(x, y + s * 0.62 + 64, team, 400, 46);
  const form = (x, list, t) =>
    list.map((r, i) => {
      const cx = x - ((list.length - 1) * 52) / 2 + i * 52;
      const [letter, color] = FORM[r] || ['?', C.gray];
      return bounce(t, 0.5 + i * 0.15, cx, 890, `<circle cx="${cx}" cy="890" r="21" fill="${color}"/>` + text(cx, 898, letter, { size: 22, weight: 800 }));
    }).join('');

  const intro = {
    seconds: 3,
    draw(t) {
      const slideIn = (1 - ease(progress(t, 0, 0.6))) * 420;
      return (
        slideTitle('МАТЧ ДНЯ') + text(TX, 410, league, { size: 34, weight: 700, color: C.muted, maxWidth: 800 }) +
        move(-slideIn, 0, head(LX, 690, 290, a, teamA)) + move(slideIn, 0, head(RX, 690, 290, b, teamB)) +
        bounce(t, 0.5, TX, 690, text(TX, 708, 'VS', { size: 52, weight: 800, color: C.gold })) +
        text(TX, 1120, 'ХТО', { size: 110, weight: 800 }) + text(TX, 1235, 'ПЕРЕМОЖЕ?', { size: 110, weight: 800 }) +
        rise(t, 0.8, text(TX, 1335, when, { size: 40, weight: 700, color: C.gold }))
      );
    },
  };
  const rows = [
    ['Очок за гру', statsA.pointsPerGame, statsB.pointsPerGame, 1],
    ['Забиває за гру', statsA.scoredPerGame, statsB.scoredPerGame, 1],
    ['Пропускає за гру', statsA.concededPerGame, statsB.concededPerGame, -1],
  ];
  const shape = {
    seconds: 4.6,
    draw: (t) =>
      slideTitle('ХТО У ФОРМІ?') + head(LX, 530, 170, a, teamA) + head(RX, 530, 170, b, teamB) +
      text(LX, 750, placeLabel(posA), { size: 26, weight: 700, color: C.muted }) + text(RX, 750, placeLabel(posB), { size: 26, weight: 700, color: C.muted }) +
      text(TX, 830, 'ОСТАННІ 5 МАТЧІВ', { size: 28, weight: 800, color: C.muted, spacing: 2 }) +
      form(LX, statsA.form, t) + form(RX, statsB.form, t) +
      rows.map(([label, x, y, better], i) => {
        const top = 960 + i * 145;
        const diff = (Number(x.toFixed(1)) - Number(y.toFixed(1))) * better;
        return rise(t, 1.3 + i * 0.5, `<rect x="70" y="${top}" width="860" height="120" rx="24" fill="${C.panel}"/>` +
          text(190, top + 79, x.toFixed(1), { size: 56, weight: 800, color: diff > 0 ? C.gold : C.white }) +
          text(TX, top + 71, label, { size: 34, weight: 700, color: C.muted }) +
          text(810, top + 79, y.toFixed(1), { size: 56, weight: 800, color: diff < 0 ? C.teal : C.white }));
      }).join(''),
  };
  const bar = (t, start, y, label, pct, color) => {
    const value = pct * ease(progress(t, start, 1));
    return (
      text(90, y, label, { size: 42, weight: 800, anchor: 'start', maxWidth: 600 }) +
      text(910, y, `${Math.round(value)}%`, { size: 64, weight: 800, color, anchor: 'end' }) +
      `<rect x="90" y="${y + 28}" width="820" height="34" rx="17" fill="#fff" opacity="0.1"/>` +
      `<rect x="90" y="${y + 28}" width="${n(Math.max(34, (820 * value) / 100))}" height="34" rx="17" fill="${color}"/>`
    );
  };
  const chances = {
    seconds: 4.4,
    draw: (t) =>
      slideTitle('ШАНСИ НА ПЕРЕМОГУ') +
      bar(t, 0.2, 510, teamName(teamA), p.winA, C.gold) + bar(t, 0.5, 690, 'Нічия', p.draw, C.gray) + bar(t, 0.8, 870, teamName(teamB), p.winB, C.teal) +
      text(TX, 1060, 'НАЙІМОВІРНІШИЙ РАХУНОК', { size: 32, weight: 800, color: C.muted, spacing: 2 }) +
      bounce(t, 1.9, TX, 1170, text(TX, 1230, p.likelyScore, { size: 170, weight: 800 })) +
      text(TX, 1320, 'Розрахунок за останніми 10 матчами', { size: 26, weight: 500, color: C.muted }) +
      text(TX, 1360, 'Не порада для ставок', { size: 26, weight: 500, color: C.muted }),
  };
  return encode([intro, shape, chances, ending('ТВІЙ ПРОГНОЗ', ['Який буде', 'рахунок?'], ['Вгадуй рахунки', 'й змагайся з друзями'], channel)]);
}
