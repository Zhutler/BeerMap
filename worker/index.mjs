// Cloudflare Worker «beermap-edit»: кнопка «Додати точку» на карте.
// Владелец пивоварни открывает свою карту по личной ссылке ?edit=<ключ>, вставляет ссылку Google Maps,
// воркер находит карточку, дописывает строку в таблицу клиента и запускает сборку.
//
// POST /api/check   { client, key }                    → { ok }  (ключ верный: показать кнопку)
// POST /api/resolve { client, key, url }               → { ok, place } | { ok, candidates } | { ok:false, error }
// POST /api/add     { client, key, placeId, type }     → { ok, row, reactivated? }
// POST /api/remove  { client, key, placeId?, name, street, house } → { ok, row }
// POST /api/phone   { client, key, placeId?, name, street, house, phone } → { ok, phone } (пусто = прибрати номер)
// POST /api/hours   { client, key, placeId?, name, street, house, hours } → { ok, hours, h } (пусто = години з Google)
// POST /api/bulk-resolve { client, key, lines: [≤8] } → { ok, results: [{ line, place | candidates | error }] }
// POST /api/address { client, key, name, line } → { ok, place } (магазин без картки Google: координати будинку)
// POST /api/add { client, key, type, address: { name, city, street, house, lat, lng } } → рядок без place_id
// POST /api/bulk-add { client, key, items: [{ placeId, type }] ≤20, build } → { ok, added, reactivated, skipped }
//   (пачками: у бесплатного Cloudflare не больше 50 запросов наружу за вызов)
// POST /api/hit     { client, kind, place? }  (без ключа, sendBeacon) → 204: счётчик статистики
// POST /api/stats   { client, key, days? }    → { ok, totals, byDay, topRoutes }
// Заморожен (не платит $10/міс, worker/billing.mjs): check → { ok, frozen, contact }, остальное → 402 с объяснением.
// «Детальніше» (worker/drinks.mjs): GET /api/drinks?client=id → { ok, drinks } · GET /api/drink-photo/<id> → картинка
// POST /api/drink-add { client, key, title, style?, abv?, volume?, text?, photo? (data:URL) } → { ok, drink }
// POST /api/drink-remove { client, key, id } → { ok }
// POST /api/taps { client, key, place, drinks: [id] } или { client, key, drink, places: [id точки] }, или { client, key, confirm: [id точки] } (состав тот же, свежая дата) → { ok, taps } («Що тут є», worker/taps.mjs)
// POST /api/sip { client, place, drink } (гость, без ключа) → { ok, sips } («П'ю тут», worker/sips.mjs)
// POST /api/bar-link { client, key, place, remove? } → { ok, token } (владелец: ссылка ?bar= для бара) · POST /api/bar-links → { ok, places }
// POST /api/bar  { client, bar } → { ok, place }; { client, bar, drinks: [id] } → { ok, taps } (бармен, только своя точка; worker/bars.mjs)
// POST /api/found { client, key } → { ok, found } (бары с табки, которых нет на карте) · found-find { venue } → как resolve · found-done { venue } → больше не спрашивать (worker/found.mjs)
// GET  /api/frozen                            → { ok, frozen: [id] } (ночная сборка их пропускает)
// POST /api/admin/list { adminKey }           → { ok, clients: [{ id, name, draft, status, changed, note, group, paidUntil, ownerSeen, flags, live }] } (worker/accounts.mjs)
// POST /api/admin/group { group } · pay { months: 1|12 } или { until } · flag { flag, on } · owner-link → { key } (везде adminKey, client)
// POST /api/admin/report { client } → источник отчёта · report-save { url, cols, auto } · report-check { text? } · report-find { rows ≤6 } · report-apply { add, link, ask, skip, remove, build } (worker/report.mjs)
//   scheduled (cron каждый час): одна карта с включённым автообновлением из отчёта, раз в день каждая
// POST /api/admin/set  { adminKey, client, status: active|frozen, note? } → { ok }
//   Ключ админки сервиса: в wrangler.toml только sha256 (ADMIN_KEY_HASH), сам ключ у владельца сервиса.
//
// Секреты воркера (кладёт CI из секретов GitHub): GOOGLE_PLACES_API_KEY, GOOGLE_SERVICE_ACCOUNT_JSON,
// DISPATCH_TOKEN (GitHub Actions: write: сборка сразу; без него точка появится после ночной сборки).
// Переменные: REPO (owner/name), BRANCH. База D1 для статистики: binding STATS (worker/stats.mjs).
import { resolveLink, resolveLine, placeToRow } from '../build/gmaps-link.mjs';
import { openSheet, placeDetails, sheetIdFromUrl } from '../build/google.mjs';
import { parsePhone } from '../build/phone.mjs';
import { parseHours } from '../build/schedule.mjs';
import { normText } from '../build/geocode/match.mjs';
import { recordHit, readStats } from './stats.mjs';
import { addressFromPlace, addressRow, sameAddress } from './address.mjs';
import { listDrinks, addDrink, removeDrink, drinkPhoto } from './drinks.mjs';
import { listTaps, setTaps } from './taps.mjs';
import { listSips, addSip, dropSips } from './sips.mjs';
import { makeBarLink, barLinks, barPlace } from './bars.mjs';
import { listFound, foundDone, resolveFound } from './found.mjs';
import { getSource, saveSource, checkReport, findRows, applyReport, runAuto, nextAuto, saveRun } from './report.mjs';
import { getStatus, setStatus, listBilling, frozenClients, STATUSES } from './billing.mjs';
import { getAccount, listAccounts, setGroup, pay, setFlag, flagsOf, newOwnerKey, ownerSeen, pulse } from './accounts.mjs';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS } });
const fail = (error, status = 400) => json({ ok: false, error }, status);

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export const hashKey = async key => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(key))));

async function loadClient(id, env) {
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(id || '')) return null;
  const repo = env.REPO || 'zhutler/BeerMap', branch = env.BRANCH || 'main';
  const r = await fetch(`https://raw.githubusercontent.com/${repo}/${branch}/clients/${id}/client.json`, { cf: { cacheTtl: 60 } });
  return r.ok ? r.json() : null;
}

/** Найденное сборкой на Untappd: лежит в репозитории рядом с настройками */
async function loadFound(id, c, env) {
  if (!c?.about?.untappd) return [];
  const r = await fetch(`https://raw.githubusercontent.com/${env.REPO || 'zhutler/BeerMap'}/${env.BRANCH || 'main'}/data/untappd/${id}.json`, { cf: { cacheTtl: 60 } });
  return r.ok ? listFound(env.STATS, id, await r.json()) : [];
}

// client.json → countries (ISO3, как в Natural Earth) → код страны в карточке Google
const ISO2 = { UKR: 'UA', POL: 'PL', MDA: 'MD', ROU: 'RO', SVK: 'SK', HUN: 'HU', CZE: 'CZ', DEU: 'DE', LTU: 'LT', LVA: 'LV', EST: 'EE', GEO: 'GE' };
const COLS = ['name', 'type', 'city', 'street', 'house', 'old_street', 'instagram', 'gmaps_url', 'place_id', 'lat', 'lng', 'note', 'active'];
const isOff = v => /^(false|ні|нет|no|0|n)$/i.test(String(v ?? '').trim());
const same = (a, b) => normText(a) === normText(b);

const FROZEN = 'Ви не можете вносити зміни на карту, оскільки послугу не продовжено. Карта для відвідувачів працює як і раніше.';
const contact = env => env.CONTACT || 'https://t.me/Zhuuk';

async function listClientIds(env) {
  const repo = env.REPO || 'zhutler/BeerMap', branch = env.BRANCH || 'main';
  // без токена GitHub режет анонимные запросы с общих адресов Cloudflare (60 в час на всех): берём токен сборки
  const headers = { 'User-Agent': 'beermap-edit', Accept: 'application/vnd.github+json', ...(env.DISPATCH_TOKEN && { Authorization: `Bearer ${env.DISPATCH_TOKEN}` }) };
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/clients?ref=${branch}`, { headers });
  if (!r.ok) throw new Error(`github contents ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).filter(x => x.type === 'dir').map(x => x.name);
}

const botEmail = env => { try { return JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON).client_email || ''; } catch { return ''; } };

async function admin(path, body, env) {
  if (!env.ADMIN_KEY_HASH || !body.adminKey || await hashKey(body.adminKey) !== env.ADMIN_KEY_HASH) return fail('Невірний ключ адмінки.', 403);
  if (!env.STATS) return fail('База не підключена.', 503);
  if (path === '/api/admin/list') {
    const [ids, billing, live, accounts] = await Promise.all([listClientIds(env), listBilling(env.STATS), pulse(env.STATS), listAccounts(env.STATS)]);
    const clients = await Promise.all(ids.map(async id => {
      const c = await loadClient(id, env) || {}, a = accounts[id] || { group: 'demo', paidUntil: '', opts: {}, ownerSeen: '' }, b = billing[id] || {};
      return { id, name: c.name || id, draft: !!c.draft, status: b.status || 'active', changed: b.changed || '', note: b.note || '',
        group: a.group, paidUntil: a.paidUntil, ownerSeen: a.ownerSeen, flags: c.about?.taps ? flagsOf(c, a.opts) : null,
        found: (await loadFound(id, c, env).catch(() => [])).map(x => x.name), live: live[id] || { today: 0, week: 0, month: 0, routes: 0, calls: 0, last: '' } };
    }));
    return json({ ok: true, clients });
  }
  const done = r => r.error ? fail(r.error) : json({ ok: true, ...r });
  const cfg = await loadClient(body.client, env);
  if (!cfg) return fail('Карту не знайдено', 404);
  switch (path) {
    case '/api/admin/set':
      if (!STATUSES.includes(body.status)) return fail('status: active або frozen');
      await setStatus(env.STATS, body.client, body.status, body.note || '');
      return json({ ok: true });
    case '/api/admin/group': return done(await setGroup(env.STATS, body.client, body.group));
    case '/api/admin/pay': return done(await pay(env.STATS, body.client, body));
    case '/api/admin/flag': return done(await setFlag(env.STATS, body.client, cfg, body.flag, body.on));
    case '/api/admin/report': return done({ source: await getSource(env.STATS, body.client), email: botEmail(env) });
    case '/api/admin/report-save': return done(await saveSource(env.STATS, body.client, body));
    case '/api/admin/report-check': return done(await checkReport(env, body.client, cfg, { text: typeof body.text === 'string' ? body.text : '', cols: Number.isInteger(body.cols?.cols?.name) && Number.isInteger(body.cols?.cols?.address) ? body.cols : null }));
    case '/api/admin/report-find': return done({ results: await findRows(env, cfg, body.rows) });
    case '/api/admin/report-apply': return done(await applyReport(env, body.client, cfg, body, triggerBuild));
    case '/api/admin/owner-link': return done(await newOwnerKey(env.STATS, body.client, hashKey));
  }
  return fail('not found', 404);
}

async function triggerBuild(env, client) {
  if (!env.DISPATCH_TOKEN) return false;
  const repo = env.REPO || 'zhutler/BeerMap';
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/build-deploy.yml/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.DISPATCH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'beermap-edit', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: env.BRANCH || 'main', inputs: { client } }), // быстрая сборка только этого клиента
  });
  return r.status === 204;
}

export async function handle(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const path = new URL(request.url).pathname;
  if (request.method === 'GET' && path === '/') return json({ ok: true, service: 'beermap-edit' });
  if (request.method === 'GET' && path === '/api/drinks') {
    const id = new URL(request.url).searchParams.get('client');
    const c = env.STATS && await loadClient(id, env);
    if (!c) return fail('Карту не знайдено', 404);
    return json({ ok: true, flags: flagsOf(c, (await getAccount(env.STATS, id)).opts), drinks: await listDrinks(env.STATS, id, new URL(request.url).origin), taps: await listTaps(env.STATS, id), sips: await listSips(env.STATS, id) });
  }
  if (request.method === 'GET' && path.startsWith('/api/drink-photo/')) {
    const ph = env.STATS && await drinkPhoto(env.STATS, path.split('/').pop());
    if (!ph) return new Response('not found', { status: 404, headers: CORS });
    return new Response(ph.bytes, { headers: { 'Content-Type': ph.type, 'Cache-Control': 'public, max-age=31536000, immutable', ...CORS } });
  }
  // Личная страница владельца сервиса: HTML лежит в D1 (таблица pages), адрес = случайный slug. В поиск не попадает
  if (request.method === 'GET' && path.startsWith('/my/')) {
    const slug = path.slice(4);
    const row = /^[a-f0-9]{20}$/.test(slug) && env.STATS
      && (await env.STATS.prepare('SELECT html FROM pages WHERE slug = ?1').bind(slug).all().catch(() => ({ results: [] }))).results[0];
    if (!row) return new Response('not found', { status: 404 });
    return new Response(row.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'private, no-cache' } });
  }
  if (request.method === 'GET' && path === '/api/frozen') return json({ ok: true, frozen: await frozenClients(env.STATS) });
  if (request.method !== 'POST' || !path.startsWith('/api/')) return fail('not found', 404);

  let body;
  try { body = await request.json(); } catch { return fail('bad json'); }
  if (path.startsWith('/api/admin/')) {
    try { return await admin(path, body, env); } catch (e) { console.error(e); return fail(`Технічна помилка: ${String(e.message).slice(0, 160)}`, 502); } // админке можно видеть причину
  }
  const client = await loadClient(body.client, env);
  if (!client) return fail('Карту не знайдено', 404);
  if (path === '/api/hit') { // посетители карты: без ключа, ответ не нужен
    try { if (env.STATS) await recordHit(env.STATS, body.client, body); } catch (e) { console.error(e); }
    return new Response(null, { status: 204, headers: CORS });
  }
  if (path === '/api/bar') {
    if (!env.STATS || !client.about?.taps) return fail('На цій карті відміток немає.', 404);
    try {
      const place = await barPlace(env.STATS, body.client, body.bar);
      if (!place) return fail('Посилання для бару більше не діє. Попросіть у пивоварні нове.', 403);
      if (await getStatus(env.STATS, body.client) === 'frozen') return fail('Пивоварня тимчасово не оновлює карту.', 402);
      if (body.drinks == null) return json({ ok: true, place });
      const r = await setTaps(env.STATS, body.client, { place, drinks: body.drinks });
      if (r.error) return fail(r.error, 422);
      await dropSips(env.STATS, body.client, { place });
      return json({ ok: true, place, ...r });
    } catch (e) { console.error(e); return fail('Не вдалося зберегти. Спробуйте ще раз.', 500); }
  }
  if (path === '/api/sip') {
    if (!env.STATS || !client.about?.taps || !flagsOf(client, (await getAccount(env.STATS, body.client)).opts).guests) return fail('На цій карті відміток немає.', 404);
    try {
      const r = await addSip(env.STATS, body.client, body, request.headers.get('CF-Connecting-IP') || '', env.GOOGLE_SERVICE_ACCOUNT_JSON || env.DISPATCH_TOKEN || '');
      return r.error ? fail(r.error, 422) : json({ ok: true, ...r });
    } catch (e) { console.error(e); return fail('Не вдалося зберегти. Спробуйте ще раз.', 500); }
  }
  let acc;
  try { acc = await getAccount(env.STATS, body.client); } catch (e) { console.error(e); return fail('Технічна помилка. Спробуйте ще раз за хвилину.', 502); } // без бази старый ключ не принимаем
  const ownHash = acc.keyHash || client.editKeyHash;
  if (!ownHash || !body.key || await hashKey(body.key) !== ownHash) return fail('Посилання для редагування застаріло. Попросіть нове.', 403);
  const sid = sheetIdFromUrl(client.sheetCsvUrl);

  try {
    const frozen = await getStatus(env.STATS, body.client) === 'frozen';
    if (frozen && path !== '/api/check') return json({ ok: false, frozen: true, error: FROZEN, contact: contact(env) }, 402);
    // одна клітинка точки (phone, hours). У старих таблицях такої колонки немає: дописуємо
    const setField = async (field, value, reply) => {
      const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid);
      const { header, rows } = await sheet.read();
      const c = h => header.indexOf(h);
      const live = rows.filter(x => !isOff(x.values[c('active')]));
      const hit = live.find(x => same(x.values[c('name')], body.name) && same(x.values[c('street')], body.street) && same(x.values[c('house')], body.house))
        || (body.placeId && live.find(x => x.values[c('place_id')] === body.placeId));
      if (!hit) return fail('Цієї точки вже немає в таблиці.', 404);
      const col = c(field) < 0 ? header.length : c(field);
      await sheet.update([...(c(field) < 0 ? [{ row: 1, col, value: field }] : []), { row: hit.row, col, value }]);
      return json({ ok: true, row: hit.row, ...reply, built: await triggerBuild(env, body.client) });
    };
    switch (path) {
      case '/api/check':
        if (env.STATS) await ownerSeen(env.STATS, body.client, acc).catch(e => console.error(e));
        return frozen ? json({ ok: true, frozen: true, name: client.name, message: FROZEN, contact: contact(env) })
        : json({ ok: true, name: client.name, instant: !!env.DISPATCH_TOKEN, stats: !!env.STATS, flags: flagsOf(client, acc.opts) });
      case '/api/stats': {
        if (!env.STATS) return fail('Статистика ще не підключена.', 503);
        return json({ ok: true, ...await readStats(env.STATS, body.client, Math.min(Math.max(+body.days || 30, 1), 365)) });
      }

      case '/api/resolve': {
        const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid);
        const { header, rows } = await sheet.read();
        const pc = header.indexOf('place_id'), ac = header.indexOf('active'), cc = header.indexOf('city');
        // города клиента по числу точек: подсказка для ссылок без координат (share.google)
        const cnt = {}; rows.forEach(x => { const c = x.values[cc]; if (c && !isOff(x.values[ac])) cnt[c] = (cnt[c] || 0) + 1; });
        const cities = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
        const r = await resolveLink(body.url, { apiKey: env.GOOGLE_PLACES_API_KEY, cities });
        if (r.error) return fail(r.error, 422);
        const countries = (client.countries || ['UKR']).map(c => ISO2[c]);
        const bad = countries.every(Boolean) && (r.place ? [r.place] : r.candidates).every(p => p.country && !countries.includes(p.country));
        if (bad) return fail('Цей заклад за межами країни, яку показує карта.', 422);
        if (r.place) {
          const dup = rows.find(x => x.values[pc] === r.place.place_id);
          if (dup) r.place.existing = isOff(dup.values[ac]) ? 'inactive' : 'active';
        }
        return json({ ok: true, ...r });
      }

      case '/api/found': return json({ ok: true, found: env.STATS ? await loadFound(body.client, client, env) : [] });
      case '/api/found-done': {
        const r = await foundDone(env.STATS, body.client, body.venue);
        return r.error ? fail(r.error, 422) : json({ ok: true });
      }
      case '/api/found-find': {
        const x = (await loadFound(body.client, client, env)).find(f => f.venue === body.venue);
        if (!x) return fail('Цього місця вже немає в списку. Оновіть сторінку.', 404);
        const r = await resolveFound(x, { apiKey: env.GOOGLE_PLACES_API_KEY });
        if (r.error) return fail(r.error, 422);
        const { header, rows } = await (await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid)).read();
        const pc = header.indexOf('place_id'), ac = header.indexOf('active');
        for (const p of r.place ? [r.place] : r.candidates) { const dup = rows.find(y => y.values[pc] === p.place_id); if (dup) p.existing = isOff(dup.values[ac]) ? 'inactive' : 'active'; }
        return json({ ok: true, ...r });
      }

      case '/api/address': { // магазин без картки Google: адреса → координати будинку
        const line = String(body.line || '').trim().slice(0, 200), name = String(body.name || '').trim();
        if (!name || line.length < 5) return fail('Вкажіть назву і адресу: місто, вулицю, номер будинку.');
        const r = await resolveLine(line, { apiKey: env.GOOGLE_PLACES_API_KEY });
        const place = (r.place ? [r.place] : r.candidates || []).map(x => addressFromPlace(x, name)).find(Boolean);
        if (!place) return fail('Не знайшли таку адресу. Перевірте місто, вулицю і номер будинку.', 422);
        const countries = (client.countries || ['UKR']).map(c => ISO2[c]);
        if (countries.every(Boolean) && place.country && !countries.includes(place.country)) return fail('Ця адреса за межами країни, яку показує карта.', 422);
        return json({ ok: true, place });
      }

      case '/api/add': {
        if (body.address) { // за адресою, без картки Google
          const { row, error } = addressRow(body.address, body.type);
          if (error) return fail(error);
          const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid);
          const { header, rows } = await sheet.read();
          const col = h => header.indexOf(h), ac = col('active');
          const dup = rows.find(x => !isOff(x.values[ac]) && sameAddress(row, { city: x.values[col('city')], street: x.values[col('street')], house: x.values[col('house')] }));
          if (dup) return fail(`За цією адресою вже є точка на карті (рядок ${dup.row}).`, 409);
          const n = await sheet.append(header.map(h => row[h] ?? ''));
          const built = await triggerBuild(env, body.client);
          return json({ ok: true, row: n, name: row.name, place: row, built });
        }
        if (!/^[A-Za-z0-9_-]{10,}$/.test(body.placeId || '')) return fail('Немає закладу');
        const type = body.type === 'bar' ? 'bar' : 'shop';
        const row = placeToRow(await placeDetails(env.GOOGLE_PLACES_API_KEY, body.placeId));
        row.type = type; row.active = 'так';
        const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid);
        const { header, rows } = await sheet.read();
        const missing = COLS.filter(c => !['old_street', 'note', 'gmaps_url', 'instagram'].includes(c) && !header.includes(c));
        if (missing.length) return fail(`У таблиці немає колонок: ${missing.join(', ')}`, 500);
        const pc = header.indexOf('place_id'), ac = header.indexOf('active');
        const dup = rows.find(x => x.values[pc] === row.place_id);
        if (dup) {
          if (!isOff(dup.values[ac])) return fail(`«${row.name}» вже є на карті.`, 409);
          await sheet.update([{ row: dup.row, col: ac, value: 'так' }]);
          const built = await triggerBuild(env, body.client);
          return json({ ok: true, row: dup.row, reactivated: true, name: row.name, built });
        }
        const n = await sheet.append(header.map(h => row[h] ?? ''));
        const built = await triggerBuild(env, body.client);
        return json({ ok: true, row: n, name: row.name, place: row, built });
      }

      case '/api/bulk-resolve': {
        const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 8).map(String);
        const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid);
        const { header, rows } = await sheet.read();
        const pc = header.indexOf('place_id'), ac = header.indexOf('active'), cc = header.indexOf('city');
        const cnt = {}; rows.forEach(x => { const c = x.values[cc]; if (c && !isOff(x.values[ac])) cnt[c] = (cnt[c] || 0) + 1; });
        const cities = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
        const have = new Map(rows.map(x => [x.values[pc], isOff(x.values[ac]) ? 'inactive' : 'active']));
        const results = [];
        for (const line of lines) {
          try {
            const r = await resolveLine(line, { apiKey: env.GOOGLE_PLACES_API_KEY, cities });
            for (const p of r.place ? [r.place] : r.candidates || []) if (have.has(p.place_id)) p.existing = have.get(p.place_id);
            results.push({ line, ...r });
          } catch (e) { console.error(e); results.push({ line, error: 'Технічна помилка, спробуйте ще раз.' }); }
        }
        return json({ ok: true, results });
      }

      case '/api/bulk-add': {
        const items = (Array.isArray(body.items) ? body.items : []).slice(0, 20).filter(x => /^[A-Za-z0-9_-]{10,}$/.test(x?.placeId || ''));
        const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid);
        const { header, rows } = await sheet.read();
        const pc = header.indexOf('place_id'), ac = header.indexOf('active');
        const byId = new Map(rows.map(x => [x.values[pc], x]));
        const toAppend = [], reactivate = [], skipped = [], added = [], done = new Set();
        for (const it of items) {
          if (done.has(it.placeId)) continue; // повтор в той же пачке
          done.add(it.placeId);
          const dup = byId.get(it.placeId);
          if (dup && !isOff(dup.values[ac])) { skipped.push(dup.values[header.indexOf('name')] || it.placeId); continue; }
          if (dup) { reactivate.push({ row: dup.row, col: ac, value: 'так' }); added.push(dup.values[header.indexOf('name')]); continue; }
          const row = placeToRow(await placeDetails(env.GOOGLE_PLACES_API_KEY, it.placeId));
          row.type = it.type === 'bar' ? 'bar' : 'shop'; row.active = 'так';
          toAppend.push(header.map(h => row[h] ?? '')); added.push(row.name);
        }
        if (reactivate.length) await sheet.update(reactivate);
        if (toAppend.length) await sheet.appendRows(toAppend);
        const built = body.build !== false && added.length ? await triggerBuild(env, body.client) : false;
        return json({ ok: true, added, reactivated: reactivate.length, skipped, built });
      }

      case '/api/remove': {
        const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid);
        const { header, rows } = await sheet.read();
        const c = h => header.indexOf(h), ac = c('active');
        if (ac < 0) return fail('У таблиці немає колонки active', 500);
        const live = rows.filter(x => !isOff(x.values[ac]));
        const hit = (body.placeId && live.find(x => x.values[c('place_id')] === body.placeId))
          || live.find(x => same(x.values[c('name')], body.name) && same(x.values[c('street')], body.street) && same(x.values[c('house')], body.house));
        if (!hit) return fail('Цієї точки вже немає в таблиці.', 404);
        await sheet.update([{ row: hit.row, col: ac, value: 'ні' }]);
        const built = await triggerBuild(env, body.client);
        return json({ ok: true, row: hit.row, built });
      }
      case '/api/phone': { // номер магазину: кнопка дзвінка в картці
        const phone = parsePhone(body.phone);
        if (phone === null) return fail('Не схоже на номер телефону. Приклад: 095 123 45 67.', 422);
        return await setField('phone', phone, { phone });
      }
      case '/api/hours': { // години від власника: головніші за Google; порожньо = знову години з Google
        const hours = String(body.hours ?? '').trim(), h = parseHours(hours);
        if (h === null) return fail('Не розібрали години. Приклад: 10:00–22:00.', 422);
        return await setField('hours', hours, { hours, h });
      }
      case '/api/drink-add': {
        if (!env.STATS) return fail('База не підключена.', 503);
        const r = await addDrink(env.STATS, body.client, body);
        if (r.error) return fail(r.error, 422);
        return json({ ok: true, drink: r });
      }
      case '/api/taps': {
        if (!env.STATS) return fail('База не підключена.', 503);
        const r = await setTaps(env.STATS, body.client, body);
        if (r.error) return fail(r.error, 422);
        if (body.confirm == null) await dropSips(env.STATS, body.client, body);
        return json({ ok: true, ...r });
      }
      case '/api/bar-link': {
        if (!env.STATS) return fail('База не підключена.', 503);
        const r = await makeBarLink(env.STATS, body.client, body.place, body.remove === true);
        return r.error ? fail(r.error, 422) : json({ ok: true, ...r });
      }
      case '/api/bar-links': return json({ ok: true, places: env.STATS ? await barLinks(env.STATS, body.client) : [] });
      case '/api/drink-remove': {
        if (!env.STATS) return fail('База не підключена.', 503);
        return await removeDrink(env.STATS, body.client, body.id) ? json({ ok: true }) : fail('Цього напою вже немає.', 404);
      }
      default: return fail('not found', 404);
    }
  } catch (e) {
    console.error(e);
    return fail('Технічна помилка. Спробуйте ще раз за хвилину; якщо не минає, напишіть нам.', 502); // подробности только в логах воркера
  }
}

export async function scheduled(env) {
  if (!env.STATS) return null;
  const client = await nextAuto(env.STATS, await frozenClients(env.STATS));
  if (!client) return null;
  let result;
  try { const cfg = await loadClient(client, env); result = cfg ? await runAuto(env, client, cfg, triggerBuild) : { error: 'карты больше нет' }; }
  catch (e) { console.error(e); result = { error: String(e.message).slice(0, 200) }; }
  await saveRun(env.STATS, client, result); // и при сбое: следующая попытка завтра, причина видна в админке
  return { client, result };
}

export default { fetch: (request, env) => handle(request, env), scheduled: (event, env, ctx) => ctx.waitUntil(scheduled(env)) };
