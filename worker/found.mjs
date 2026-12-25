// «Ваше пиво випили в …»: заведения из табки (Untappd), которых нет на карте. Находит build/untappd.mjs (data/untappd/<id>.json → found),
// владелец по своей ссылке отвечает «Так» (обычное добавление точки) или «Ні» (больше не спрашиваем). Решённые помним в D1:
//   CREATE TABLE found_done (client TEXT, venue TEXT, at TEXT, PRIMARY KEY (client, venue))
import { resolveLine } from '../build/gmaps-link.mjs';

const NEAR = 300; // м: карточка Google дальше от точки на табке = другое заведение
const meters = (a, b) => { const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r; return Math.hypot(x, y) * 6371000; };
const ensure = db => db.prepare('CREATE TABLE IF NOT EXISTS found_done (client TEXT, venue TEXT, at TEXT, PRIMARY KEY (client, venue))').bind().run();

/** Новые места, на которые владелец ещё не ответил: [{ venue, name, address, c, beers, at, n }] */
export async function listFound(db, client, data) {
  const all = Array.isArray(data?.found) ? data.found : [];
  if (!all.length) return [];
  await ensure(db);
  const done = new Set((await db.prepare('SELECT venue FROM found_done WHERE client = ?1').bind(client).all()).results.map(x => x.venue));
  return all.filter(x => !done.has(x.venue));
}
export async function foundDone(db, client, venue) {
  if (typeof venue !== 'string' || !/^\/v\/[^\s"<>]{1,150}$/.test(venue)) return { error: 'Не зрозуміли, про яке місце мова. Оновіть сторінку.' };
  await ensure(db);
  await db.prepare('INSERT OR REPLACE INTO found_done (client, venue, at) VALUES (?1, ?2, ?3)').bind(client, venue, new Date().toISOString().slice(0, 10)).run();
  return {};
}
/** Место с табки → карточка Google рядом с ним. Другое название не выдаём за найденное: пусть подтвердит человек */
export async function resolveFound(x, { apiKey, resolve = resolveLine }) {
  let near = [], sure = false;
  for (const line of [[x.name, x.address].filter(Boolean).join(', '), x.name]) {
    const r = await resolve(line, { apiKey });
    near = (r.place ? [r.place] : r.candidates || []).filter(p => meters([p.lat, p.lng], x.c) <= NEAR);
    sure = !!r.place;
    if (near.length) break;
  }
  if (!near.length) return { error: `Не знайшли «${x.name}» у Google. Вставте посилання на заклад або додайте за адресою.` };
  return near.length === 1 && sure ? { place: near[0] } : { candidates: near };
}
