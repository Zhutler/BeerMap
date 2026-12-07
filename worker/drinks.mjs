// «Детальніше» на карте: карточки напитков клиента (фото, название, стиль, алкоголь, объём, описание).
// Владелец добавляет и убирает их сам по своей ссылке (это часть ежемесячной платы: заморожен → нельзя).
// Хранятся в той же D1 (binding STATS), фото как data:URL (уже уменьшено в браузере владельца), отдаём картинкой.
//   CREATE TABLE drinks (id TEXT PRIMARY KEY, client TEXT NOT NULL, pos INTEGER NOT NULL, title TEXT NOT NULL, style TEXT,
//                        abv TEXT, volume TEXT, text TEXT, photo TEXT, created TEXT)
export const MAX_DRINKS = 40;
export const MAX_PHOTO = 400_000; // символов data:URL (~300 КБ картинки): браузер владельца ужимает до 800 px
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS drinks (id TEXT PRIMARY KEY, client TEXT NOT NULL, pos INTEGER NOT NULL, title TEXT NOT NULL, style TEXT, abv TEXT, volume TEXT, text TEXT, photo TEXT, created TEXT)').bind().run();
}

/** Список напитков клиента без самих фото: фото отдельной ссылкой, чтобы список грузился мгновенно. */
export async function listDrinks(db, client, base) {
  await ensure(db);
  const { results } = await db.prepare('SELECT id, title, style, abv, volume, text, photo IS NOT NULL AND photo != \'\' AS hasPhoto FROM drinks WHERE client = ?1 ORDER BY pos, created').bind(client).all();
  return results.map(({ hasPhoto, ...d }) => ({ ...d, photo: hasPhoto ? `${base}/api/drink-photo/${d.id}` : '' }));
}

/** Проверяет и сохраняет напиток; ошибка: строка для владельца. */
export async function addDrink(db, client, body) {
  await ensure(db);
  const d = { title: clip(body.title, 60), style: clip(body.style, 40), abv: clip(body.abv, 10), volume: clip(body.volume, 12), text: clip(body.text, 400) };
  if (!d.title) return { error: 'Вкажіть назву напою.' };
  const photo = String(body.photo || '');
  if (photo && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) return { error: 'Фото має бути картинкою (JPG, PNG або WebP).' };
  if (photo.length > MAX_PHOTO) return { error: 'Фото завелике, спробуйте інше.' };
  const { results: [{ n, top }] } = await db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(pos), 0) AS top FROM drinks WHERE client = ?1').bind(client).all();
  if (n >= MAX_DRINKS) return { error: `Не більше ${MAX_DRINKS} напоїв на карті.` };
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  await db.prepare('INSERT INTO drinks (id, client, pos, title, style, abv, volume, text, photo, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
    .bind(id, client, top + 1, d.title, d.style, d.abv, d.volume, d.text, photo, new Date().toISOString()).run();
  return { id, ...d };
}

export async function removeDrink(db, client, id) {
  await ensure(db);
  const { results } = await db.prepare('SELECT id FROM drinks WHERE id = ?1 AND client = ?2').bind(String(id || ''), client).all();
  if (!results.length) return false;
  await db.prepare('DELETE FROM drinks WHERE id = ?1 AND client = ?2').bind(id, client).run();
  return true;
}

/** Фото напитка картинкой (для <img src>), кешируется надолго: у нового фото новый id. */
export async function drinkPhoto(db, id) {
  await ensure(db);
  const { results } = await db.prepare('SELECT photo FROM drinks WHERE id = ?1').bind(String(id || '')).all();
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(results[0]?.photo || '');
  if (!m) return null;
  return { type: m[1], bytes: Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)) };
}
