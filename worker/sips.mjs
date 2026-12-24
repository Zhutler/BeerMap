// «П'ю тут»: гость карты отмечает, что пьёт в этой точке. Без регистрации, бесплатно для всех карт с витриной (about.taps).
//   CREATE TABLE sips (client TEXT, place TEXT, drink TEXT, day TEXT, who TEXT, PRIMARY KEY (client, place, drink, day, who))
// Близко ли гость к точке, проверяет сам браузер: координаты сюда не приходят. who = хеш адреса с солью, новой каждый день:
// нужен только против накрутки, человека по нему не узнать. Старше трёх недель удаляем.
const day = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
const ID = /^[a-z0-9-]{1,70}$/, KEEP = 21, PER_GUEST = 12, PER_MAP = 600;

async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS sips (client TEXT, place TEXT, drink TEXT, day TEXT, who TEXT, PRIMARY KEY (client, place, drink, day, who))').bind().run();
}
async function whoHash(ip, salt) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${day()}|${ip}`));
  return [...new Uint8Array(b)].slice(0, 8).map(x => x.toString(16).padStart(2, '0')).join('');
}
/** Свежие отметки гостей: [{ place, drink, at, n }], n = сколько гостей за три недели */
export async function listSips(db, client) {
  await ensure(db);
  return (await db.prepare('SELECT place, drink, MAX(day) AS at, COUNT(*) AS n FROM sips WHERE client = ?1 AND day >= ?2 GROUP BY place, drink').bind(client, day(new Date(Date.now() - KEEP * 864e5))).all()).results;
}
export async function addSip(db, client, { place, drink }, ip, salt) {
  await ensure(db);
  if (!ID.test(place || '') || !ID.test(drink || '')) return { error: 'Не зрозуміли, що саме відмітити. Оновіть сторінку.' };
  if (!(await db.prepare('SELECT id FROM drinks WHERE id = ?1 AND client = ?2').bind(drink, client).all()).results.length) return { error: 'Цього напою вже немає.' };
  const who = await whoHash(ip, salt), t = day();
  const { results: [c] } = await db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(who = ?3), 0) AS mine FROM sips WHERE client = ?1 AND day = ?2').bind(client, t, who).all();
  if (c.mine >= PER_GUEST || c.n >= PER_MAP) return { error: 'На сьогодні відміток уже досить. Гарного вечора!' };
  await db.prepare('INSERT OR IGNORE INTO sips (client, place, drink, day, who) VALUES (?1, ?2, ?3, ?4, ?5)').bind(client, place, drink, t, who).run();
  await db.prepare('DELETE FROM sips WHERE day < ?1').bind(day(new Date(Date.now() - KEEP * 864e5))).run();
  return { sips: await listSips(db, client) };
}
/** Владелец сохранил свой список: лишние отметки гостей в этой точке (или этого напитка) убираем */
export async function dropSips(db, client, { place, drink }) {
  await ensure(db);
  if (place != null) await db.prepare('DELETE FROM sips WHERE client = ?1 AND place = ?2 AND drink NOT IN (SELECT drink FROM taps WHERE client = ?1 AND place = ?2)').bind(client, place).run();
  else if (drink != null) await db.prepare('DELETE FROM sips WHERE client = ?1 AND drink = ?2 AND place NOT IN (SELECT place FROM taps WHERE client = ?1 AND drink = ?2)').bind(client, drink).run();
}
