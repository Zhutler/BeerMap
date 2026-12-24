// «Що тут є»: какие напитки из витрины сейчас стоят в точке. Отмечает владелец карты (about.taps: true в client.json).
//   CREATE TABLE taps (client TEXT, place TEXT, drink TEXT, at TEXT, PRIMARY KEY (client, place, drink))
// at = день последней отметки: гостю показываем дату, а старше трёх недель не показываем вовсе (template/app.js, TAPS_DAYS).
const day = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
const ID = /^[a-z0-9-]{1,70}$/;
const ids = (v, max) => [...new Set((Array.isArray(v) ? v : []).filter(x => typeof x === 'string' && ID.test(x)))].slice(0, max);

async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS taps (client TEXT, place TEXT, drink TEXT, at TEXT, PRIMARY KEY (client, place, drink))').bind().run();
}
/** Только отметки существующих напитков: [{ place, drink, at }] */
export async function listTaps(db, client) {
  await ensure(db);
  return (await db.prepare('SELECT t.place, t.drink, t.at FROM taps t JOIN drinks d ON d.id = t.drink AND d.client = t.client WHERE t.client = ?1').bind(client).all()).results;
}
/** «Усе актуально»: состав тот же, обновляем только дату. places: [id точки] */
async function confirmTaps(db, client, places) {
  const list = ids(places, 1000);
  if (!list.length) return { error: 'Не зрозуміли, що саме підтвердити. Оновіть сторінку.' };
  await db.prepare('UPDATE taps SET at = ?2 WHERE client = ?1 AND place IN (SELECT value FROM json_each(?3))').bind(client, day(), JSON.stringify(list)).run();
  return { taps: await listTaps(db, client) };
}
/** Одной точке – список напитков; или одному напитку – список точек. Повторная отметка обновляет дату. */
export async function setTaps(db, client, { place, drink, drinks, places, confirm }) {
  await ensure(db);
  if (confirm != null) return confirmTaps(db, client, confirm);
  const byPlace = place != null, key = byPlace ? place : drink;
  if (typeof key !== 'string' || !ID.test(key)) return { error: 'Не зрозуміли, що саме змінити. Оновіть сторінку.' };
  const list = ids(byPlace ? drinks : places, byPlace ? 40 : 1000);
  if (!byPlace) {
    const { results } = await db.prepare('SELECT id FROM drinks WHERE id = ?1 AND client = ?2').bind(key, client).all();
    if (!results.length) return { error: 'Цього напою вже немає.' };
  }
  await db.prepare(`DELETE FROM taps WHERE client = ?1 AND ${byPlace ? 'place' : 'drink'} = ?2`).bind(client, key).run();
  // одним запросом: у бесплатного Cloudflare ограничено число обращений к базе за вызов
  if (list.length) await db.prepare(byPlace
    ? 'INSERT OR REPLACE INTO taps (client, place, drink, at) SELECT ?1, ?2, d.id, ?3 FROM json_each(?4) j JOIN drinks d ON d.id = j.value AND d.client = ?1'
    : 'INSERT OR REPLACE INTO taps (client, place, drink, at) SELECT ?1, j.value, ?2, ?3 FROM json_each(?4) j').bind(client, key, day(), JSON.stringify(list)).run();
  return { taps: await listTaps(db, client) };
}
