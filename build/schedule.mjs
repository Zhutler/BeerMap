// Часы работы, вписанные вручную (колонка hours или кнопка «Змінити години»): главнее часов из Google.
// «10:00-23:00» (щодня) · «пн-пт 10-22; сб, нд 11-23» · «щодня 10-22; нд вихідний» · «пн 10-14, 15-20» · «цілодобово».
// Пусто → [], непонятно → null. Результат как в build/hours.mjs: [[начало, конец]] в минутах недели от воскресенья 00:00.
const DAY = 1440, WEEK = 7 * DAY;
const DAYS = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const D = `(?:${DAYS.join('|')})`, DR = `${D}(?:\\s*-\\s*${D})?`, T = '\\d{1,2}(?:[:.]\\d{2})?';
const ITEM = new RegExp(`^(?:(щодня|${DR}(?:[\\s,]+${DR})*)[\\s:]+)?(цілодобово|вихідний|зачинено|(${T})\\s*-\\s*(${T}))(?=$|[\\s,;])[\\s,;]*`);

function daysOf(s) {
  if (!s || s === 'щодня') return [0, 1, 2, 3, 4, 5, 6];
  const out = [];
  for (const m of s.matchAll(new RegExp(`(${D})(?:\\s*-\\s*(${D}))?`, 'g'))) {
    const a = DAYS.indexOf(m[1]), b = m[2] ? DAYS.indexOf(m[2]) : a;
    for (let d = a; ; d = (d + 1) % 7) { out.push(d); if (d === b) break; }
  }
  return out;
}
function minute(t) {
  const [h, m = 0] = t.split(/[:.]/).map(Number);
  return m > 59 || h * 60 + m > DAY ? null : h * 60 + m;
}

export function parseHours(v) {
  let s = String(v ?? '').toLowerCase().replace(/[–—−]/g, '-').trim();
  if (!s) return [];
  if (s.length > 300) return null;
  const week = Array.from({ length: 7 }, () => []);
  let days = null;
  while (s) {
    const m = ITEM.exec(s); if (!m) return null;
    s = s.slice(m[0].length);
    if (m[1] || !days) { days = daysOf(m[1]); for (const d of days) week[d] = []; } // без дня: ещё один отрезок тех же дней (перерыв)
    if (m[2] === 'цілодобово') { for (const d of days) week[d] = [[0, DAY]]; continue; }
    if (!m[3]) continue; // вихідний
    const a = minute(m[3]), b = minute(m[4]);
    if (a === null || b === null || a === DAY || (a === b && a !== 0)) return null;
    for (const d of days) week[d].push([a, b <= a ? b + DAY : b]);
  }
  if (week.every(x => x.length === 1 && x[0][0] === 0 && x[0][1] === DAY)) return [[0, WEEK]];
  const out = week.flatMap((x, d) => x.map(([a, b]) => [d * DAY + a, d * DAY + b])).sort((x, y) => x[0] - y[0]);
  return out.length ? out : null; // «всегда закрыто» – это «прибрати з карти», а не часы
}
