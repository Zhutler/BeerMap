// Абонплата $10/міс: статус клиента в той же D1 (binding STATS). Модель: $50 = карта клиента навсегда,
// $10/міс = «живая» карта (редактирование владельцем, часы работы, новые функции).
// Не платит → «заморожен»: карта открывается как в последний оплаченный день, ссылка владельца ничего не меняет,
// ночная сборка его пропускает (на сайте остаётся последняя удачная версия). Карту за неуплату не выключаем.
//   CREATE TABLE billing (client TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active', changed TEXT, note TEXT NOT NULL DEFAULT '')
export const STATUSES = ['active', 'frozen'];
const kyivDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });

async function ensure(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS billing (client TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active', changed TEXT, note TEXT NOT NULL DEFAULT '')").bind().run();
}

export async function getStatus(db, client) {
  if (!db) return 'active';
  await ensure(db);
  const { results } = await db.prepare('SELECT status FROM billing WHERE client = ?1').bind(client).all();
  return results[0]?.status || 'active';
}

export async function setStatus(db, client, status, note = '') {
  if (!STATUSES.includes(status)) throw new Error(`status ${status}`);
  await ensure(db);
  await db.prepare('INSERT INTO billing (client, status, changed, note) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (client) DO UPDATE SET status = ?2, changed = ?3, note = ?4')
    .bind(client, status, kyivDay(), String(note).slice(0, 200)).run();
}

export async function listBilling(db) {
  await ensure(db);
  const { results } = await db.prepare('SELECT client, status, changed, note FROM billing').bind().all();
  return Object.fromEntries(results.map(r => [r.client, r]));
}

export async function frozenClients(db) {
  if (!db) return [];
  await ensure(db);
  const { results } = await db.prepare("SELECT client FROM billing WHERE status = 'frozen' ORDER BY client").bind().all();
  return results.map(r => r.client);
}

/** Открытия карт за `days` дней по клиентам: в админке видно, кто живой. */
export async function opensByClient(db, days = 30) {
  const from = kyivDay(new Date(Date.now() - (days - 1) * 864e5));
  try {
    const { results } = await db.prepare("SELECT client, SUM(n) AS n FROM hits WHERE kind = 'open' AND day >= ?1 GROUP BY client").bind(from).all();
    return Object.fromEntries(results.map(r => [r.client, r.n]));
  } catch { return {}; } // таблицы статистики ещё нет
}
