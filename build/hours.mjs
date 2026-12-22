// Часы работы из карточек Google (Places API, regularOpeningHours) для «Відкрито зараз».
// Кеш data/hours.json: { place_id: { at, h: [[start, end], ...], st } }, обновляем раз в 7 дней.
// Интервалы в минутах недели от воскресенья 00:00 (как у Google: day 0 = неділя), по киевскому времени заведения.
// Интервал через полночь воскресенья: end > 10080. Круглосуточно: [[0, 10080]].
import { placeDetails } from './google.mjs';

export const WEEK = 7 * 24 * 60;
const REFRESH_DAYS = 7;

/** periods из Places API → [[start, end], ...] */
export function periodsToIntervals(periods = []) {
  const out = [];
  for (const p of periods) {
    if (!p.open) continue;
    const m = t => (t.day ?? 0) * 1440 + (t.hour ?? 0) * 60 + (t.minute ?? 0);
    if (!p.close) return [[0, WEEK]]; // круглосуточно
    const s = m(p.open);
    let e = m(p.close);
    if (e <= s) e += WEEK;
    out.push([s, e]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** Для точек с place_id добавляет p.hours ([[s, e]]) и p.status ('temp' = тимчасово зачинено). */
export async function fillHours({ places, cache, env = process.env, log = () => {} }) {
  const apiKey = env.GOOGLE_PLACES_API_KEY;
  const now = Date.now();
  let fetched = 0;
  const errors = [];
  for (const p of places) {
    if (p.ownHours?.length) { p.hours = p.ownHours; continue; } // владелец вписал сам: главнее Google
    if (!p.placeId) continue;
    let hit = cache[p.placeId];
    const stale = !hit || (now - Date.parse(hit.at)) / 864e5 > REFRESH_DAYS;
    if (stale && apiKey) {
      try {
        const d = await placeDetails(apiKey, p.placeId, ['regularOpeningHours', 'businessStatus']);
        hit = cache[p.placeId] = { at: new Date(now).toISOString().slice(0, 10), h: periodsToIntervals(d.regularOpeningHours?.periods), ...(d.businessStatus === 'CLOSED_TEMPORARILY' && { st: 'temp' }) };
        fetched++;
      } catch (e) { errors.push(`${p.name}: ${e.message}`); }
    }
    if (hit) { if (hit.h?.length) p.hours = hit.h; if (hit.st) p.status = hit.st; }
  }
  if (fetched) log(`  Часы работы: обновлено ${fetched}`);
  return { fetched, errors };
}
