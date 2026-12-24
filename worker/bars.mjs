// Ссылка для бара: бармен сам отмечает, что у него на кранах, и видит только свою точку.
//   CREATE TABLE bar_links (client TEXT, place TEXT, hash TEXT, created TEXT, PRIMARY KEY (client, place))
// В базе только хеш ключа. Точку берём из ключа, а не из запроса: чужой бар по своей ссылке не изменить.
// Новая ссылка для той же точки выключает старую; закрыть совсем: remove.
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`bar|${s}`)));
const ID = /^[a-z0-9-]{1,70}$/;

async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS bar_links (client TEXT, place TEXT, hash TEXT, created TEXT, PRIMARY KEY (client, place))').bind().run();
}
/** Владелец создаёт ссылку: { token } (показываем один раз) или закрывает её */
export async function makeBarLink(db, client, place, remove) {
  await ensure(db);
  if (typeof place !== 'string' || !ID.test(place)) return { error: 'Не зрозуміли, для якої точки. Оновіть сторінку.' };
  if (remove) { await db.prepare('DELETE FROM bar_links WHERE client = ?1 AND place = ?2').bind(client, place).run(); return { removed: true }; }
  const token = hex(crypto.getRandomValues(new Uint8Array(12)));
  await db.prepare('INSERT OR REPLACE INTO bar_links (client, place, hash, created) VALUES (?1, ?2, ?3, ?4)').bind(client, place, await sha(token), new Date().toISOString()).run();
  return { token };
}
/** У каких точек есть ссылка (владельцу): [id] */
export async function barLinks(db, client) {
  await ensure(db);
  return (await db.prepare('SELECT place FROM bar_links WHERE client = ?1').bind(client).all()).results.map(r => r.place);
}
/** Точка по ключу бара или null */
export async function barPlace(db, client, token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{24}$/.test(token)) return null;
  await ensure(db);
  return (await db.prepare('SELECT place FROM bar_links WHERE client = ?1 AND hash = ?2').bind(client, await sha(token)).all()).results[0]?.place ?? null;
}
