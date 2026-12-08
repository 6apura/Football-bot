// Перетворює дані з API на гарний текст для Telegram (HTML-розмітка).
// Шрифт у Telegram змінити не можна, тому "стиль" робимо так:
// <b> — жирний, <i> — курсив, <code>/<pre> — моноширинний, <blockquote> — цитата

import { currentTz, cityOf } from './settings.js';

const LINE = '━━━━━━━━━━━━━━━━';

// Екранування символів, щоб назви команд не зламали HTML
function escape(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function teamName(team) {
  return team.shortName || team.name;
}

// Заголовок повідомлення: іконка + назва + лінія-розділювач
function title(icon, text, subtitle) {
  return `${icon} <b>${escape(text)}</b>\n` + (subtitle ? `<i>${escape(subtitle)}</i>\n` : '') + `${LINE}\n\n`;
}

// Часовий пояс береться з налаштувань чату (див. settings.js)

function formatTime(isoDate) {
  return new Date(isoDate).toLocaleTimeString('uk-UA', { timeZone: currentTz(), hour: '2-digit', minute: '2-digit' });
}

function formatDate(isoDate) {
  return new Date(isoDate).toLocaleString('uk-UA', {
    timeZone: currentTz(),
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// "субота, 13 грудня" — для групування матчів по днях
function formatDay(isoDate) {
  const day = new Date(isoDate).toLocaleDateString('uk-UA', {
    timeZone: currentTz(),
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return day[0].toUpperCase() + day.slice(1);
}

// Групує матчі по днях: { "субота, 13 грудня": [матч, матч], ... }
function groupByDay(matches) {
  const groups = new Map();
  for (const m of matches) {
    const day = formatDay(m.utcDate);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(m);
  }
  return groups;
}

// Рахунок, де переможець виділений жирним
function scoreLine(m) {
  const home = m.score.fullTime.home ?? 0;
  const away = m.score.fullTime.away ?? 0;
  const h = escape(teamName(m.homeTeam));
  const a = escape(teamName(m.awayTeam));
  const homeName = home > away ? `<b>${h}</b>` : h;
  const awayName = away > home ? `<b>${a}</b>` : a;
  return `${homeName}  <code>${home} : ${away}</code>  ${awayName}`;
}

// ---------- Турнірна таблиця ----------

// Кольорова зона для позиції в таблиці
function zone(position, total, isCL, isUpl) {
  if (isCL) {
    if (position <= 8) return '🟢'; // одразу в 1/8 фіналу
    if (position <= 24) return '🟡'; // плей-оф
    return '🔴'; // виліт
  }
  if (isUpl) {
    if (position === 1) return '🟢'; // Ліга чемпіонів
    if (position <= 3) return '🔵'; // Ліга конференцій / Ліга Європи
    if (position > total - 2) return '🔴'; // пряме вибування
    if (position > total - 4) return '🟠'; // перехідні матчі
    return '⚪';
  }
  if (position <= 4) return '🟢'; // Ліга чемпіонів
  if (position > total - 3) return '🔴'; // зона вильоту
  return '⚪';
}

export function formatStandings(leagueName, table) {
  if (table.length === 0) return title('📊', leagueName) + 'Таблиця поки недоступна.';

  // Основний етап єврокубків: 36 команд, зони однакові
  const isCL = /Ліга (чемпіонів|Європи|конференцій)/.test(leagueName);
  const isUpl = leagueName.includes('Україна');
  const lines = table.map((row) => {
    const pos = String(row.position).padStart(2);
    const name = teamName(row.team).slice(0, 13).padEnd(13);
    const games = String(row.playedGames).padStart(2);
    const diff = (row.goalDifference > 0 ? '+' : '') + row.goalDifference;
    const points = String(row.points).padStart(3);
    return `${zone(row.position, table.length, isCL, isUpl)} ${pos} ${name} ${games} ${diff.padStart(4)} ${points}`;
  });

  const header = `    # ${'Команда'.padEnd(13)}  І  +/-   О`;
  const legend = isCL
    ? '🟢 1/8 фіналу · 🟡 плей-оф · 🔴 виліт'
    : isUpl
      ? '🟢 Ліга чемпіонів · 🔵 єврокубки · 🟠 перехідні матчі · 🔴 виліт'
      : '🟢 Ліга чемпіонів · 🔴 зона вильоту';

  return (
    title('📊', leagueName, 'Турнірна таблиця') +
    `<pre>${escape(header)}\n${escape(lines.join('\n'))}</pre>\n` +
    `<blockquote>${legend}\nІ — ігри · +/- — різниця голів · О — очки</blockquote>`
  );
}

// ---------- Бомбардири ----------

const MEDALS = ['🥇', '🥈', '🥉'];

export function formatScorers(leagueName, scorers) {
  if (scorers.length === 0) return title('👟', leagueName) + 'Даних про бомбардирів поки немає.';

  const lines = scorers.map((s, i) => {
    const place = MEDALS[i] || `<code>${String(i + 1).padStart(2)}.</code>`;
    const assists = s.assists ? ` · 🅰️ ${s.assists}` : '';
    return (
      `${place} <b>${escape(s.player.name)}</b>\n` +
      `      ⚽ <b>${s.goals}</b>${assists}  <i>${escape(teamName(s.team))}</i>`
    );
  });

  return title('👟', leagueName, 'Найкращі бомбардири') + lines.join('\n');
}

// ---------- Найближчі матчі ----------

export function formatUpcoming(leagueName, matches) {
  if (matches.length === 0) return title('📅', leagueName) + 'На найближчий тиждень матчів немає.';

  const blocks = [...groupByDay(matches)].map(([day, list]) => {
    const rows = list.map(
      (m) =>
        `<code>${formatTime(m.utcDate)}</code>  ${escape(teamName(m.homeTeam))} 🆚 ${escape(teamName(m.awayTeam))}`
    );
    return `📆 <b>${day}</b>\n${rows.join('\n')}`;
  });

  return title('📅', leagueName, `Найближчі матчі · час: ${cityOf(currentTz())}`) + blocks.join('\n\n');
}

// ---------- Результати ----------

export function formatResults(leagueName, matches) {
  if (matches.length === 0) return title('🏁', leagueName) + 'За останній тиждень матчів не було.';

  const blocks = [...groupByDay(matches)].map(
    ([day, list]) => `📆 <b>${day}</b>\n${list.map(scoreLine).join('\n')}`
  );

  return title('🏁', leagueName, 'Результати за тиждень') + blocks.join('\n\n');
}

// ---------- Live ----------

// realtime = false — дані з football-data, рахунок може запізнюватися на кілька хвилин
export function formatLive({ matches, realtime }) {
  if (matches.length === 0) {
    return title('🔴', 'LIVE') + 'Зараз жоден матч не йде 💤\nЗагляньте пізніше!';
  }
  const delayNote = realtime ? '' : '\n\n<i>⏳ Рахунок може запізнюватися на кілька хвилин.</i>';

  // Групуємо по турнірах
  const byCompetition = new Map();
  for (const m of matches) {
    const name = m.competition.name;
    if (!byCompetition.has(name)) byCompetition.set(name, []);
    byCompetition.get(name).push(m);
  }

  const blocks = [...byCompetition].map(([name, list]) => {
    // Хвилина матчу ("67'") або перерва — моноширинним, щоб рахунки стояли рівно
    const clock = (m) => (m.status === 'PAUSED' ? 'пер.' : m.minute || '');
    const rows = list.map((m) => `<code>${escape(clock(m).padStart(6))}</code> ${scoreLine(m)}`);
    return `🏆 <b>${escape(name)}</b>\n${rows.join('\n')}`;
  });

  const time = formatTime(new Date().toISOString());
  return title('🔴', 'LIVE', `Оновлено о ${time}`) + blocks.join('\n\n') + delayNote;
}

// ---------- Картка команди ----------

export function formatTeam(team, { results, upcoming }) {
  const icons = [];
  const resultLines = results.map((m) => {
    const home = m.score.fullTime.home;
    const away = m.score.fullTime.away;
    // Перемога / нічия / поразка з погляду обраної команди
    const isHome = m.homeTeam.id === team.id;
    const our = isHome ? home : away;
    const their = isHome ? away : home;
    const icon = our > their ? '🟢' : our < their ? '🔴' : '⚪';
    icons.push(icon);
    return `${icon} ${scoreLine(m)}`;
  });

  const upcomingLines = upcoming.map((m) => {
    const vs = `${escape(teamName(m.homeTeam))} 🆚 ${escape(teamName(m.awayTeam))}`;
    const competition = `\n      <i>${escape(m.competition.name)}</i>`;
    // Матч уже йде — показуємо рахунок замість часу
    if (m.status === 'IN_PLAY' || m.status === 'PAUSED') {
      return `🔴 <b>LIVE</b>  ${scoreLine(m)}${competition}`;
    }
    return `<code>${formatDate(m.utcDate)}</code>  ${vs}${competition}`;
  });

  // Форма: від найстаршого матчу до найсвіжішого
  const form = icons.length ? `📈 Форма: ${[...icons].reverse().join('')}\n` : '';

  return (
    title('🛡', team.name, team.venue ? `🏟 ${team.venue}` : '') +
    form +
    `\n🏁 <b>Останні матчі</b>\n${resultLines.join('\n') || '<i>Немає даних</i>'}\n\n` +
    `📅 <b>Найближчі матчі</b>\n${upcomingLines.join('\n') || '<i>Поки не заплановано</i>'}`
  );
}

// ---------- Склад команди ----------

// Прапори для найчастіших громадянств (API дає назву країни англійською)
const FLAGS = {
  England: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', Scotland: '🏴󠁧󠁢󠁳󠁣󠁴󠁿', Wales: '🏴󠁧󠁢󠁷󠁬󠁳󠁿', 'Northern Ireland': '🇬🇧', Ireland: '🇮🇪',
  Spain: '🇪🇸', Germany: '🇩🇪', Italy: '🇮🇹', France: '🇫🇷', Portugal: '🇵🇹', Netherlands: '🇳🇱',
  Belgium: '🇧🇪', Switzerland: '🇨🇭', Austria: '🇦🇹', Denmark: '🇩🇰', Norway: '🇳🇴', Sweden: '🇸🇪',
  Poland: '🇵🇱', Ukraine: '🇺🇦', Czechia: '🇨🇿', 'Czech Republic': '🇨🇿', Slovakia: '🇸🇰', Croatia: '🇭🇷',
  Serbia: '🇷🇸', Slovenia: '🇸🇮', Hungary: '🇭🇺', Romania: '🇷🇴', Greece: '🇬🇷', Turkey: '🇹🇷',
  Georgia: '🇬🇪', Albania: '🇦🇱', Iceland: '🇮🇸', Finland: '🇫🇮', Russia: '🇷🇺',
  Brazil: '🇧🇷', Argentina: '🇦🇷', Uruguay: '🇺🇾', Colombia: '🇨🇴', Ecuador: '🇪🇨', Chile: '🇨🇱',
  Paraguay: '🇵🇾', Mexico: '🇲🇽', 'United States': '🇺🇸', USA: '🇺🇸', Canada: '🇨🇦', Japan: '🇯🇵',
  'Korea Republic': '🇰🇷', 'South Korea': '🇰🇷', Australia: '🇦🇺', Morocco: '🇲🇦', Algeria: '🇩🇿',
  Tunisia: '🇹🇳', Egypt: '🇪🇬', Senegal: '🇸🇳', Nigeria: '🇳🇬', Ghana: '🇬🇭', "Côte d'Ivoire": '🇨🇮',
  'Ivory Coast': '🇨🇮', Cameroon: '🇨🇲', Mali: '🇲🇱', Guinea: '🇬🇳', Gabon: '🇬🇦', 'DR Congo': '🇨🇩',
  'Congo DR': '🇨🇩', Jamaica: '🇯🇲', Israel: '🇮🇱', Bosnia: '🇧🇦', 'Bosnia-Herzegovina': '🇧🇦',
};

const POSITIONS = [
  ['Goalkeeper', '🧤 Воротарі'],
  ['Defence', '🛡 Захисники'],
  ['Midfield', '🎯 Півзахисники'],
  ['Offence', '⚡ Нападники'],
];

function age(dateOfBirth) {
  if (!dateOfBirth) return null;
  const born = new Date(dateOfBirth);
  const now = new Date();
  let years = now.getFullYear() - born.getFullYear();
  const hadBirthday =
    now.getMonth() > born.getMonth() || (now.getMonth() === born.getMonth() && now.getDate() >= born.getDate());
  if (!hadBirthday) years--;
  return years;
}

function playerLine(p) {
  // Для українських клубів немає громадянства, зате є номер
  const flag = p.nationality
    ? FLAGS[p.nationality] || '🏳️'
    : `<code>${String(p.number ?? '').padStart(2)}</code>`;
  const years = p.age ?? age(p.dateOfBirth);
  return `${flag} ${escape(p.name)}` + (years ? `  <i>${years} р.</i>` : '');
}

export function formatSquad(team) {
  const squad = team.squad || [];
  if (squad.length === 0) return title('👥', team.name, 'Склад') + 'Даних про склад поки немає.';

  const coach = team.coach?.name
    ? `🧑‍💼 <b>Тренер:</b> ${FLAGS[team.coach.nationality] || ''} ${escape(team.coach.name)}\n\n`
    : '';

  // Гравці, у яких позиція незвична (наприклад, null), підуть в окрему групу
  const known = POSITIONS.map(([key]) => key);
  const groups = [...POSITIONS, [null, '👤 Інші']];

  const blocks = groups
    .map(([key, label]) => {
      const players = squad.filter((p) => (key ? p.position === key : !known.includes(p.position)));
      if (players.length === 0) return '';
      players.sort((a, b) => a.name.localeCompare(b.name));
      return `<b>${label}</b> · ${players.length}\n${players.map(playerLine).join('\n')}`;
    })
    .filter(Boolean);

  const ages = squad.map((p) => p.age ?? age(p.dateOfBirth)).filter(Boolean);
  const avgAge = ages.length ? (ages.reduce((s, a) => s + a, 0) / ages.length).toFixed(1) : null;
  const footer =
    `<blockquote>👥 Гравців: ${squad.length}` + (avgAge ? ` · середній вік ${avgAge}` : '') + `</blockquote>`;

  return title('👥', team.name, 'Склад команди') + coach + blocks.join('\n\n') + '\n\n' + footer;
}

// ---------- Порівняння команд ----------

const FORM_ICONS = { W: '🟢', D: '⚪', L: '🔴' };

// Смужка-шкала для відсотків: ███████░░░
function bar(percent) {
  const filled = Math.round(percent / 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

export function formatCompare({ teamA, teamB, statsA, statsB, posA, posB, nextMatch, headToHead, prediction }) {
  const nameA = teamName(teamA);
  const nameB = teamName(teamB);
  const tlaA = (teamA.tla || nameA.slice(0, 3)).toUpperCase();
  const tlaB = (teamB.tla || nameB.slice(0, 3)).toUpperCase();

  // Шапка: коли наступна зустріч і хто вдома
  let meeting = '🏟 <i>Найближчим часом не грають — рахуємо як на нейтральному полі</i>';
  if (nextMatch) {
    meeting =
      `📆 <b>Наступна зустріч:</b> <code>${formatDate(nextMatch.utcDate)}</code>\n` +
      `🏟 ${escape(teamName(nextMatch.homeTeam))} грає вдома · <i>${escape(nextMatch.competition.name)}</i>`;
  }

  // Таблиця порівняння (моноширинна, щоб колонки стояли рівно)
  const row = (label, a, b) => `${label.padEnd(13)}${String(a).padStart(7)}${String(b).padStart(7)}`;
  const pos = (p) => (p ? `${p.position}` : '—');
  const fixed = (n) => n.toFixed(2);
  const record = (s) => `${s.wins}-${s.draws}-${s.losses}`;
  const table = [
    row('', tlaA, tlaB),
    row('Місце', pos(posA), pos(posB)),
    row('Очок за гру', fixed(statsA.pointsPerGame), fixed(statsB.pointsPerGame)),
    row('Забиває', fixed(statsA.scoredPerGame), fixed(statsB.scoredPerGame)),
    row('Пропускає', fixed(statsA.concededPerGame), fixed(statsB.concededPerGame)),
    row('В-Н-П', record(statsA), record(statsB)),
  ].join('\n');

  const form = (s) => s.form.map((r) => FORM_ICONS[r]).join('') || '—';

  const h2h = headToHead.length
    ? `\n🤝 <b>Особисті зустрічі</b>\n${headToHead.map(scoreLine).join('\n')}\n`
    : '';

  const p = prediction;
  const chances =
    `🎯 <b>Шанси на перемогу</b>\n` +
    `<code>${bar(p.winA)} ${String(p.winA).padStart(3)}%</code>  ${escape(nameA)}\n` +
    `<code>${bar(p.draw)} ${String(p.draw).padStart(3)}%</code>  Нічия\n` +
    `<code>${bar(p.winB)} ${String(p.winB).padStart(3)}%</code>  ${escape(nameB)}\n\n` +
    `⚽ Очікувані голи: <b>${p.goalsA.toFixed(1)} — ${p.goalsB.toFixed(1)}</b>\n` +
    `🔮 Найімовірніший рахунок: <b>${p.likelyScore}</b>`;

  return (
    title('⚖️', `${nameA} vs ${nameB}`, 'Порівняння команд') +
    meeting +
    `\n\n📋 <b>Останні ${Math.max(statsA.games, statsB.games)} матчів</b>\n<pre>${escape(table)}</pre>\n` +
    `📈 Форма ${escape(tlaA)}: ${form(statsA)}\n` +
    `📈 Форма ${escape(tlaB)}: ${form(statsB)}\n` +
    h2h +
    `\n${chances}\n\n` +
    `<blockquote>📐 Статистична оцінка за моделлю Пуассона: сила атаки й захисту за останні матчі ` +
    `+ перевага свого поля. Не враховує травми, склад і мотивацію.\n` +
    `⚠️ Це не порада для ставок: у коефіцієнти букмекерів закладена маржа, і на дистанції ставки збиткові.</blockquote>`
  );
}

// ---------- Склад на матч ----------

const LINES = [
  ['G', '🧤'],
  ['D', '🛡'],
  ['M', '🎯'],
  ['F', '⚡'],
];

// Гравець: "7 Saka" (номер моноширинним, щоб номери стояли рівно)
function shirt(p) {
  return `<code>${String(p.number ?? '').padStart(2)}</code> ${escape(p.name)}`;
}

function lineupBlock(lineup, icon) {
  const players = lineup.startXI.map((x) => x.player);
  // grid "рядок:позиція" — сортуємо гравців у лінії зліва направо
  const col = (p) => Number((p.grid || '0:0').split(':')[1]);

  const lines = LINES.map(([pos, lineIcon]) => {
    const inLine = players.filter((p) => p.pos === pos).sort((a, b) => col(a) - col(b));
    return inLine.length ? `${lineIcon} ${inLine.map(shirt).join(' · ')}` : '';
  }).filter(Boolean);

  const subs = (lineup.substitutes || []).map((x) => x.player);
  const subsText = subs.length
    ? `\n🔄 <i>Запасні:</i> ${subs.map((p) => `${p.number ?? ''} ${escape(p.name)}`.trim()).join(', ')}`
    : '';
  const coach = lineup.coach?.name ? `\n🧑‍💼 <i>Тренер:</i> ${escape(lineup.coach.name)}` : '';

  return (
    `${icon} <b>${escape(lineup.team.name)}</b>` +
    (lineup.formation ? `  <code>${escape(lineup.formation)}</code>` : '') +
    `\n${lines.join('\n')}${coach}${subsText}`
  );
}

export function formatLineup(team, { match, next, lineups, isLive, notFound }) {
  const nextText = next
    ? `\n\n📅 Наступний матч: <code>${formatDate(next.utcDate)}</code> ` +
      `${escape(teamName(next.homeTeam))} 🆚 ${escape(teamName(next.awayTeam))}`
    : '';

  if (!match) {
    return (
      title('📋', team.name, 'Склад на матч') +
      'Зараз немає матчу, для якого відомий склад.\n' +
      '⏰ Склади оголошують приблизно <b>за годину до початку</b> — загляни тоді.' +
      nextText
    );
  }

  const status = isLive ? '🔴 LIVE' : match.status === 'FINISHED' ? '🏁 Завершено' : '⏳ Скоро початок';
  const header =
    title('📋', `${teamName(match.homeTeam)} vs ${teamName(match.awayTeam)}`, 'Склади на матч') +
    `${status} · <code>${formatDate(match.utcDate)}</code> · <i>${escape(match.competition.name)}</i>\n\n`;

  if (notFound) return header + '🤷 Не вдалося знайти цей матч у базі складів.' + nextText;

  if (lineups.length === 0) {
    return (
      header +
      '⏳ Склади ще не оголошені.\nЇх публікують приблизно <b>за годину до початку</b> — спробуй трохи пізніше.'
    );
  }

  const [home, away] = lineups;
  return (
    header +
    lineupBlock(home, '🏠') +
    '\n\n' +
    lineupBlock(away, '✈️') +
    `\n\n<blockquote>🧤 воротар · 🛡 захист · 🎯 півзахист · ⚡ атака</blockquote>`
  );
}

// ---------- Деталі матчу ----------

function minute(e) {
  return `${e.time.elapsed}${e.time.extra ? '+' + e.time.extra : ''}'`;
}

function eventLine(e) {
  const t = `<code>${minute(e).padStart(6)}</code>`;
  const who = escape(e.player?.name || '');
  const team = `<i>${escape(e.team?.name || '')}</i>`;
  const assist = e.assist?.name;

  if (e.type === 'Goal') {
    if (e.detail === 'Missed Penalty') return `${t} ❌ ${who} — незабитий пенальті · ${team}`;
    const note = e.detail === 'Own Goal' ? ' (автогол)' : e.detail === 'Penalty' ? ' (пен.)' : '';
    return `${t} ⚽ <b>${who}</b>${note}${assist ? ` 🅰️ ${escape(assist)}` : ''} · ${team}`;
  }
  if (e.type === 'Card') {
    const icon = e.detail === 'Red Card' ? '🟥' : e.detail.includes('Second') ? '🟨🟥' : '🟨';
    return `${t} ${icon} ${who} · ${team}`;
  }
  if (e.type === 'subst') {
    // У API-Football: player — хто пішов, assist — хто вийшов на заміну
    return `${t} ⬆️ ${escape(assist || '')} ⬇️ ${who} · ${team}`;
  }
  if (e.type === 'Var') return `${t} 📺 VAR: ${escape(e.detail)} · ${team}`;
  return '';
}

const STAT_ROWS = [
  ['Ball Possession', 'Володіння'],
  ['expected_goals', 'xG'],
  ['Total Shots', 'Удари'],
  ['Shots on Goal', 'У ствол'],
  ['Corner Kicks', 'Кутові'],
  ['Fouls', 'Фоли'],
  ['Yellow Cards', 'Жовті'],
  ['Red Cards', 'Червоні'],
  ['Offsides', 'Офсайди'],
  ['Total passes', 'Паси'],
];

function statsTable(match, statistics) {
  if (!statistics || statistics.length < 2) return '';
  const value = (side, type) => {
    const v = statistics[side].statistics.find((s) => s.type === type)?.value;
    return v === null || v === undefined ? '0' : String(v);
  };
  const home = (match.homeTeam.tla || 'ГОС').slice(0, 4);
  const away = (match.awayTeam.tla || 'ГОСТ').slice(0, 4);
  const rows = [`${''.padEnd(12)}${home.padStart(6)}${away.padStart(6)}`];
  for (const [type, label] of STAT_ROWS) {
    rows.push(`${label.padEnd(12)}${value(0, type).padStart(6)}${value(1, type).padStart(6)}`);
  }

  // Шкала володіння м'ячем
  const possession = parseInt(value(0, 'Ball Possession'), 10);
  const possessionBar = Number.isFinite(possession)
    ? `\n<code>${escape(home)} ${'▰'.repeat(Math.round(possession / 10))}${'▱'.repeat(10 - Math.round(possession / 10))} ${escape(away)}</code>`
    : '';

  return `📊 <b>Статистика</b>${possessionBar}\n<pre>${escape(rows.join('\n'))}</pre>`;
}

export function formatDetails(team, { match, next, isLive, events, statistics, notFound }) {
  const nextText = next
    ? `\n\n📅 Наступний матч: <code>${formatDate(next.utcDate)}</code> ` +
      `${escape(teamName(next.homeTeam))} 🆚 ${escape(teamName(next.awayTeam))}`
    : '';

  if (!match) {
    return title('⚽', team.name, 'Деталі матчу') + 'Зараз немає матчу, що йде або щойно завершився.' + nextText;
  }

  const home = match.score.fullTime.home ?? 0;
  const away = match.score.fullTime.away ?? 0;
  const status = isLive ? '🔴 LIVE' : '🏁 Завершено';
  const header =
    title('⚽', `${teamName(match.homeTeam)} ${home}:${away} ${teamName(match.awayTeam)}`, 'Деталі матчу') +
    `${status} · <code>${formatDate(match.utcDate)}</code> · <i>${escape(match.competition.name)}</i>\n\n`;

  if (notFound) return header + '🤷 Не вдалося знайти цей матч у базі подій.';

  const important = (events || []).filter((e) => ['Goal', 'Card', 'Var'].includes(e.type));
  const subs = (events || []).filter((e) => e.type === 'subst');
  const timeline = important.map(eventLine).filter(Boolean);
  const subsText = subs.length ? `\n\n🔄 <b>Заміни</b>\n${subs.map(eventLine).join('\n')}` : '';

  return (
    header +
    `📝 <b>Події</b>\n${timeline.join('\n') || '<i>Поки нічого не сталося</i>'}` +
    subsText +
    '\n\n' +
    statsTable(match, statistics)
  ).trim();
}

// ---------- Улюблені команди ----------

export function formatFavorites(teams) {
  if (teams.length === 0) {
    return (
      title('⭐', 'Мої команди') +
      'Ти ще не стежиш за жодною командою.\n\n' +
      'Відкрий картку команди (просто напиши назву клубу) і натисни <b>⭐ Стежити</b>.\n\n' +
      '<blockquote>Що надсилатиму:\n⏰ нагадування перед матчем + склади\n⚽ кожен гол\n🏁 фінальний рахунок\n\n' +
      '⚙️ Що й коли надсилати — у Налаштуваннях</blockquote>'
    );
  }
  return (
    title('⭐', 'Мої команди', `${teams.length} з 5`) +
    teams.map((t) => `🛡 <b>${escape(t.name)}</b>`).join('\n') +
    '\n\n<blockquote>⏰ нагадування перед матчем + склади\n⚽ кожен гол\n🏁 фінальний рахунок\n\n' +
    '⚙️ Що й коли надсилати — у Налаштуваннях</blockquote>'
  );
}

// ---------- Сповіщення ----------

function compactLineup(lineup) {
  const players = lineup.startXI.map((x) => x.player);
  const col = (p) => Number((p.grid || '0:0').split(':')[1]);
  const lines = ['G', 'D', 'M', 'F']
    .map((pos) =>
      players
        .filter((p) => p.pos === pos)
        .sort((a, b) => col(a) - col(b))
        .map((p) => escape(p.name))
        .join(', ')
    )
    .filter(Boolean);
  return `<b>${escape(lineup.team.name)}</b>${lineup.formation ? ` <code>${escape(lineup.formation)}</code>` : ''}\n${lines.join(' — ')}`;
}

// lineups === null — склади вимкнені в налаштуваннях, про них не пишемо
export function formatReminder(match, lineups) {
  let lineupText = '';
  if (lineups?.length) lineupText = `\n\n📋 <b>Склади оголошено:</b>\n${lineups.map(compactLineup).join('\n\n')}`;
  else if (lineups) lineupText = '\n\n📋 <i>Склади ще не оголошено — надішлю, щойно з\'являться.</i>';
  return (
    `⏰ <b>Скоро матч!</b>\n` +
    `${escape(teamName(match.homeTeam))} 🆚 ${escape(teamName(match.awayTeam))}\n` +
    `🕒 <code>${formatTime(match.utcDate)}</code> · <i>${escape(match.competition.name)}</i>` +
    lineupText
  );
}

export function formatLineupNotice(match, lineups) {
  return (
    `📋 <b>Склади на матч</b>\n` +
    `${escape(teamName(match.homeTeam))} 🆚 ${escape(teamName(match.awayTeam))} · <code>${formatTime(match.utcDate)}</code>\n\n` +
    lineups.map(compactLineup).join('\n\n')
  );
}

export function formatGoal(match, goal, scoringSide) {
  const scorer = goal
    ? `\n<code>${minute(goal)}</code> <b>${escape(goal.player?.name || '')}</b>` +
      (goal.detail === 'Own Goal' ? ' (автогол)' : goal.detail === 'Penalty' ? ' (пен.)' : '') +
      (goal.assist?.name ? ` 🅰️ ${escape(goal.assist.name)}` : '')
    : '';
  const who = scoringSide === 'home' ? teamName(match.homeTeam) : teamName(match.awayTeam);
  return `⚽ <b>ГОЛ! ${escape(who)}</b>\n${scoreLine(match)}${scorer}`;
}

export function formatDisallowed(match) {
  return `❌ <b>Гол скасовано</b>\n${scoreLine(match)}`;
}

export function formatFinal(match) {
  return `🏁 <b>Фінальний свисток</b>\n${scoreLine(match)}\n<i>${escape(match.competition.name)}</i>`;
}

// ---------- Гра "Вгадай рахунок" ----------

export function formatPredictIntro() {
  return (
    title('🎯', 'Вгадай рахунок') +
    'Обери лігу, потім матч — і напиши свій прогноз.\n\n' +
    '<blockquote>🎯 Точний рахунок — <b>3 очки</b>\n✅ Вгадав переможця або нічию — <b>1 очко</b>\n' +
    'Прогноз приймається до початку матчу. Можна змінювати.</blockquote>'
  );
}

export function predictionButtonText(match, prediction) {
  const time = formatDate(match.utcDate).replace(', ', ' ');
  const mark = prediction ? ` ✅ ${prediction.home}:${prediction.away}` : '';
  return `${time} ${teamName(match.homeTeam)} – ${teamName(match.awayTeam)}${mark}`;
}

export function formatPredictPrompt(match) {
  return (
    `🎯 <b>${escape(teamName(match.homeTeam))} 🆚 ${escape(teamName(match.awayTeam))}</b>\n` +
    `🕒 <code>${formatDate(match.utcDate)}</code> · <i>${escape(match.competition.name)}</i>\n\n` +
    '✍️ Напиши рахунок, наприклад <b>2:1</b>'
  );
}

// За 2 години до матчу улюбленої команди
export function formatPredictReminder(match) {
  return (
    `🎯 <b>Встигни зробити прогноз!</b>\n` +
    `${escape(teamName(match.homeTeam))} 🆚 ${escape(teamName(match.awayTeam))}\n` +
    `🕒 <code>${formatDate(match.utcDate)}</code> · <i>${escape(match.competition.name)}</i>\n\n` +
    '👇 Натисни рахунок — точний дає 3 очки, вгаданий результат — 1'
  );
}

export function formatPredictSaved(match, home, away) {
  return (
    `✅ <b>Прогноз прийнято!</b>\n` +
    `${escape(teamName(match.homeTeam))}  <code>${home} : ${away}</code>  ${escape(teamName(match.awayTeam))}\n\n` +
    '<i>Результат і очки надішлю після фінального свистка.</i>'
  );
}

export function formatPredictResults(match, results) {
  const sorted = [...results].sort((a, b) => b.points - a.points);
  const icon = (p) => (p === 3 ? '🎯' : p === 1 ? '✅' : '❌');
  const lines = sorted.map(
    (r) => `${icon(r.points)} ${escape(r.name)} — <code>${r.home}:${r.away}</code> → <b>+${r.points}</b>`
  );
  return `🎯 <b>Результати прогнозів</b>\n${scoreLine(match)}\n\n${lines.join('\n')}`;
}

export function formatLeaderboard(rows) {
  if (rows.length === 0) {
    return title('🏆', 'Таблиця прогнозистів') + 'Ще ніхто не набрав очок. Зроби перший прогноз — кнопка 🎯 Прогнози!';
  }
  const place = (i) => MEDALS[i] || `<code>${String(i + 1).padStart(2)}.</code>`;
  const lines = rows.slice(0, 15).map(
    (r, i) => `${place(i)} <b>${escape(r.name)}</b> — <b>${r.points}</b> очк.  <i>🎯${r.exact} ✅${r.outcome} · матчів ${r.played}</i>`
  );
  return title('🏆', 'Таблиця прогнозистів') + lines.join('\n') + '\n\n<blockquote>🎯 точних рахунків · ✅ вгаданих результатів</blockquote>';
}
