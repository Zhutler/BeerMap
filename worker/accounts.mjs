// Админка: группа карты, «оплачено до», переключатели функций и ключ владельца. Всё в той же D1 (binding STATS), в репозитории этого нет.
//   CREATE TABLE accounts (client TEXT PRIMARY KEY, grp TEXT, paid_until TEXT, key_hash TEXT, opts TEXT, owner_seen TEXT)
// key_hash главнее editKeyHash из client.json: новая ссылка владельца работает сразу, без сборки, старая сразу умирает.
export const GROUPS = ['client', 'demo', 'own'];
export const FLAGS = ['guests', 'barList', 'showcase']; // «П'ю тут» · список «Посилання для барів» · кнопка витрины
const FIELDS = ['grp', 'paid_until', 'key_hash', 'opts', 'owner_seen'];
const kyivDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const realDay = s => DAY.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS accounts (client TEXT PRIMARY KEY, grp TEXT, paid_until TEXT, key_hash TEXT, opts TEXT, owner_seen TEXT)').bind().run();
}
const parse = s => { try { return JSON.parse(s) || {}; } catch { return {}; } };
const shape = r => ({ group: r?.grp || 'demo', paidUntil: r?.paid_until || '', keyHash: r?.key_hash || '', opts: parse(r?.opts), ownerSeen: r?.owner_seen || '' });

export async function getAccount(db, client) {
  if (!db) return shape();
  await ensure(db);
  return shape((await db.prepare('SELECT * FROM accounts WHERE client = ?1').bind(client).all()).results[0]);
}
export async function listAccounts(db) {
  await ensure(db);
  return Object.fromEntries((await db.prepare('SELECT * FROM accounts').bind().all()).results.map(r => [r.client, shape(r)]));
}
async function put(db, client, field, value) {
  if (!FIELDS.includes(field)) throw new Error(`field ${field}`);
  await ensure(db);
  await db.prepare(`INSERT INTO accounts (client, ${field}) VALUES (?1, ?2) ON CONFLICT (client) DO UPDATE SET ${field} = ?2`).bind(client, value).run();
}
export async function setGroup(db, client, group) {
  if (!GROUPS.includes(group)) return { error: 'group: client, demo или own' };
  await put(db, client, 'grp', group); return { group };
}
/** День через n месяцев; 31 января + 1 = 28 (29) февраля */
export function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
/** «Оплатил»: продлеваем от прежнего срока (заплатил на пару дней позже – день оплаты не сползает), а после долгого перерыва от сегодня */
export async function pay(db, client, { months, until }, today = kyivDay()) {
  if (until != null) {
    if (until !== '' && !realDay(until)) return { error: 'Дата: ГГГГ-ММ-ДД' };
    await put(db, client, 'paid_until', until); return { paidUntil: until };
  }
  if (months !== 1 && months !== 12) return { error: 'months: 1 или 12' };
  const { paidUntil } = await getAccount(db, client);
  const next = addMonths(paidUntil && paidUntil >= addMonths(today, -1) ? paidUntil : today, months);
  await put(db, client, 'paid_until', next); return { paidUntil: next };
}
/** Что сейчас включено: client.json + переключатели админки. Без витрины и кранов в client.json включать нечего */
export function flagsOf(client, opts = {}) {
  const A = client.about, taps = !!A?.taps, def = { guests: taps && A.guests !== false, barList: taps && A.barList === true, showcase: !!A };
  return Object.fromEntries(FLAGS.map(f => [f, taps && typeof opts[f] === 'boolean' ? opts[f] : def[f]]));
}
export async function setFlag(db, client, cfg, flag, on) {
  if (!FLAGS.includes(flag) || typeof on !== 'boolean') return { error: 'Неизвестный переключатель' };
  if (!cfg.about?.taps) return { error: 'У этой карты нет витрины с кранами: сначала её нужно собрать' };
  const { opts } = await getAccount(db, client); opts[flag] = on;
  await put(db, client, 'opts', JSON.stringify(opts)); return { flags: flagsOf(cfg, opts) };
}
/** Новая ссылка владельца. Ключ отдаём один раз, в базе только хеш */
export async function newOwnerKey(db, client, hashKey) {
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(15)))).replace(/\+/g, '-').replace(/\//g, '_');
  await put(db, client, 'key_hash', await hashKey(key)); return { key };
}
export async function ownerSeen(db, client, acc, today = kyivDay()) { if (acc.ownerSeen !== today) await put(db, client, 'owner_seen', today); }

/** Живое по всем картам: открытия сегодня, за 7 и 30 дней, маршруты и звонки за 7 дней, последний день с открытием */
export async function pulse(db, now = Date.now()) {
  const d = n => kyivDay(new Date(now - n * 864e5)), today = d(0), week = d(6), month = d(29);
  try {
    const { results } = await db.prepare(`SELECT client,
      SUM(CASE WHEN kind = 'open' AND day = ?1 THEN n ELSE 0 END) AS today, SUM(CASE WHEN kind = 'open' AND day >= ?2 THEN n ELSE 0 END) AS week,
      SUM(CASE WHEN kind = 'open' AND day >= ?3 THEN n ELSE 0 END) AS month, SUM(CASE WHEN kind = 'route' AND day >= ?2 THEN n ELSE 0 END) AS routes,
      SUM(CASE WHEN kind = 'call' AND day >= ?2 THEN n ELSE 0 END) AS calls, MAX(CASE WHEN kind = 'open' THEN day END) AS last FROM hits GROUP BY client`).bind(today, week, month).all();
    return Object.fromEntries(results.map(({ client, ...r }) => [client, r]));
  } catch { return {}; } // таблицы статистики ещё нет
}
