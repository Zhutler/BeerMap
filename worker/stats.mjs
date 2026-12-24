// Статистика карты для пивоварни: счётчики по дням в Cloudflare D1 (binding STATS).
// Без cookies и IP: только «клиент, день, событие, точка → число». Схема:
//   CREATE TABLE hits (client TEXT, day TEXT, kind TEXT, place TEXT DEFAULT '', n INTEGER DEFAULT 0,
//                      PRIMARY KEY (client, day, kind, place))
export const KINDS = ['open', 'route', 'share', 'near', 'order', 'call', 'drinks', 'taps']; // order: перехід у магазин/застосунок клієнта; call: дзвінок у точку; drinks: відкрили вікно про компанію й напої; taps: «Що тут є» у точці
const PLACE_KINDS = new Set(['route', 'share', 'call', 'taps']); // по точке считаем маршрут, «Поділитися» и звонок
const kyivDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' }); // YYYY-MM-DD

export async function recordHit(db, client, body) {
  const kind = String(body.kind || '');
  if (!KINDS.includes(kind)) return false;
  const place = PLACE_KINDS.has(kind) && /^[a-z0-9-]{1,70}$/.test(body.place || '') ? body.place : '';
  await db.prepare('INSERT INTO hits (client, day, kind, place, n) VALUES (?1, ?2, ?3, ?4, 1) ON CONFLICT (client, day, kind, place) DO UPDATE SET n = n + 1')
    .bind(client, kyivDay(), kind, place).run();
  return true;
}

/** За последние `days` дней: итоги по событиям, открытия по дням, топ точек по маршрутам. */
export async function readStats(db, client, days = 30) {
  const from = kyivDay(new Date(Date.now() - (days - 1) * 864e5));
  const totals = Object.fromEntries(KINDS.map(k => [k, 0]));
  const { results: t } = await db.prepare('SELECT kind, SUM(n) AS n FROM hits WHERE client = ?1 AND day >= ?2 GROUP BY kind').bind(client, from).all();
  for (const r of t) totals[r.kind] = r.n;
  const { results: byDay } = await db.prepare("SELECT day, SUM(n) AS n FROM hits WHERE client = ?1 AND day >= ?2 AND kind = 'open' GROUP BY day ORDER BY day").bind(client, from).all();
  const top = async kind => (await db.prepare("SELECT place, SUM(n) AS n FROM hits WHERE client = ?1 AND day >= ?2 AND kind = ?3 AND place != '' GROUP BY place ORDER BY n DESC LIMIT 10").bind(client, from, kind).all()).results;
  return { days, from, totals, byDay, topRoutes: await top('route'), topCalls: await top('call') };
}
