// «Отчёт с клиентами»: карта берёт точки из таблицы, которую броварня и так ведёт (кому возит пиво).
// Ссылка на Google-таблицу – сами раз в день (cron воркера); Excel/PDF – текстом, вставленным в админку.
// На карту само попадает только совпавшее по названию, городу, улице и дому. Остальное ждёт ответа человека, наугад ничего не ставим.
// Из отчёта берём только название и адрес. В D1 помним, какая строка какой точке соответствует:
//   CREATE TABLE report_src (client TEXT PRIMARY KEY, url TEXT, cols TEXT, auto INTEGER, ran TEXT, result TEXT)
//   CREATE TABLE report_links (client TEXT, k TEXT, ref TEXT, state TEXT, name TEXT, gone TEXT, PRIMARY KEY (client, k))
//   state: on = точка на карте · ask = нашли неуверенно, ждёт человека · skip = не показывать; gone = с какого дня строки нет в отчёте
import { resolveLine, placeToRow } from '../build/gmaps-link.mjs';
import { openSheet, placeDetails, sheetIdFromUrl, gidFromUrl } from '../build/google.mjs';
import { placeNameMatches, translit } from '../build/places.mjs';
import { normText } from '../build/geocode/match.mjs';
import { addressFromPlace, addressRow } from './address.mjs';

export const GONE_DAYS = 7;   // клиент мог просто не заказать на этой неделе: сами убираем только после недели отсутствия
const AUTO_FIND = 6;          // новых строк за один автоматический запуск (у бесплатного воркера 50 запросов наружу)
const MAX_ROWS = 20000, MAX_TEXT = 3e6;
const kyivDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
const isOff = v => /^(false|ні|нет|no|0|n)$/i.test(String(v ?? '').trim());
const cell = v => String(v ?? '').replace(/\s+/g, ' ').trim();

/* ---------- разбор чужой таблицы ---------- */
// от лучшего к худшему: «Торгова точка» важнее «Контрагента» (там обычно ФОП)
const HEADS = {
  name: [/торгов\S*\s+точк/, /^(заклад|заведени|магазин|бар$|паб$|точка)/, /^(назва|название|name)\s*(заклад|заведени|магазин|точк|клі|кли)?\S*$/, /^(клієнт|клиент|покупець|покупатель|партнер)/, /^(контрагент|найменування|наименование)/],
  address: [/^(?!.*юр).*адрес\S*\s+(доставк|закладу|точк|магазин)/, /^(?!.*юр).*адрес/, /адрес|^address/],
  city: [/^(місто|город|city)/, /насел\S*\s+пункт|^нп$/],
  street: [/^(вулиц|улиц|street)/],
  house: [/^(будин|№\s*буд|номер буд|дом$|house)/],
  alt: [/^(контрагент|клієнт|клиент|покупець|покупатель)/], // у кого торговая точка не заполнена, берём отсюда
};
export function findColumns(values) {
  let best = null;
  values.slice(0, 20).forEach((r, row) => {
    const cells = (r || []).map(x => normText(cell(x))), cols = {};
    for (const [k, list] of Object.entries(HEADS)) for (const re of list) {
      const i = cells.findIndex((x, j) => x && x.length < 60 && re.test(x) && !Object.values(cols).includes(j));
      if (i >= 0) { cols[k] = i; break; }
    }
    const ok = cols.name != null && (cols.address != null || cols.street != null);
    if (ok && (!best || Object.keys(cols).length > Object.keys(best.cols).length)) best = { row, cols };
  });
  return best;
}
/** Вставленное из Excel (табуляции) или PDF/заметок (строка = «Назва, місто, адреса») */
export function textToValues(text) {
  const lines = String(text || '').split(/\r?\n/).filter(x => x.trim());
  if (lines.some(x => x.includes('\t'))) return lines.map(x => x.split('\t').map(c => (/^".*"$/.test(c) ? c.slice(1, -1).replace(/""/g, '"') : c)));
  if (lines.filter(x => x.includes(';')).length > lines.length / 2) return lines.map(x => x.split(';'));
  return [['Назва', 'Адреса'], ...lines.map(x => { const i = x.indexOf(','); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1)]; })];
}
const TOTAL = /^(разом|всього|усього|итого|всего|підсумок)(?!\p{L})/iu;
// «ФОП Петренко І.І. "Паб Хміль"» → «Паб Хміль»; без кавычек убираем только форму собственности
export function cleanName(s) {
  const t = cell(s), q = t.match(/[«"“]([^»"”]{3,})[»"”]/)?.[1];
  return cell(q || t.replace(/^(ФОП|ФЛП|ТОВ|ООО|ПП|СПД)(?!\p{L})\.?\s*/iu, ''));
}
// В 1С клиент часто записан юрлицом: «ФОП Петренко І.І.», «Петренко Іван Іванович». Это не название бара:
// на карту такое имя не ставим никогда, ищем заведение по адресу и даём выбрать человеку (один раз: строку запоминаем).
const PERSON = /(?<!\p{L})\p{Lu}[\p{L}'’-]+\s+(\p{Lu}\.\s*\p{Lu}\.?|\p{Lu}[\p{L}'’]+\s+\p{Lu}[\p{L}'’]*(ович|йович|івна|ївна|евич|овна|евна|ич))(?!\p{L})/u;
export const isLegal = s => { const t = cell(s); return PERSON.test(t) || (/^(ФОП|ФЛП|ТОВ|ООО|ПП|СПД|ПрАТ|АТ)(?!\p{L})/iu.test(t) && !/[«"“][^»"”]{3,}[»"”]/.test(t)); };
/** → { cols, header, rows: [{ key, name, city, addr }], noAddress } или { header, need: true }, если колонки не узнали */
export function parseReport(values, fixed) {
  const auto = findColumns(values), head = fixed?.row ?? auto?.row ?? Math.max(0, values.findIndex(r => (r || []).filter(x => cell(x)).length > 1));
  const header = (values[head] || []).map(cell), cols = fixed?.cols || auto?.cols;
  const width = Math.max(header.length, ...values.slice(head, head + 5).map(r => (r || []).length), 0);
  const out = { header: Array.from({ length: width }, (_, i) => header[i] || `Колонка ${i + 1}`), sample: values.slice(head + 1, head + 4).map(r => (r || []).map(x => cell(x).slice(0, 40))), row: head };
  if (!cols || cols.name == null || (cols.address == null && cols.street == null)) return { ...out, need: true, rows: [], noAddress: 0 };
  const seen = new Set(), rows = []; let noAddress = 0;
  for (const r of values.slice(head + 1, head + 1 + MAX_ROWS)) {
    const at = k => (cols[k] == null ? '' : cell(r?.[cols[k]]));
    const title = at('name') || at('alt'), name = cleanName(title).slice(0, 80), city = at('city').replace(/^(місто|м\.|город|г\.)\s*/i, '').slice(0, 60);
    const addr = (at('address') || [at('street'), at('house')].filter(Boolean).join(', ')).slice(0, 160);
    if (!name || TOTAL.test(name)) continue;
    if (!addr) { if (!/^[\d\s.,]+$/.test(name)) noAddress++; continue; } // одни числа – хвост широкой таблицы, а не клиент
    const key = [name, city, addr].map(normText).join('|');
    if (!seen.has(key)) { seen.add(key); rows.push({ key, name, city, addr, ...(!/[«"“][^»"”]{3,}[»"”]/.test(title) && isLegal(title) && { legal: true }) }); } // один клиент = много отгрузок
  }
  return { ...out, cols, rows, noAddress };
}

/* ---------- та ли это точка ---------- */
const flat = s => translit(s).replace(/[^a-z0-9]+/g, ' ').trim();
const fold = s => s.replace(/[ey]/g, 'i').replace(/(.)\1/g, '$1'); // отчёт бывает на русском: Одесса/Одеса, Киев/Київ, Днепр/Дніпро
const TYPES = /^(vulytsia|vul|prospekt|prosp|pr|bulvar|bulv|bul|provulok|prov|ploshcha|pl|shose|naberezhna|uzviz|maidan|tupyk|ulytsa|ul)$/;
const TITLES = /^(akademik|heneral|marshal|kniaz|kapitan|polkovnyk|leitenant|hetman|heroi|profesor|doktor)/; // «Академіка Корольова» и «Академіка Вільямса» – разные улицы
export function sameSpot(row, p) {
  const text = fold(flat(`${row.city} ${row.addr}`)).split(' '), has = x => { const w = fold(x); return text.some(t => t === w || (Math.min(t.length, w.length) >= 5 && t.slice(0, 5) === w.slice(0, 5))); };
  const words = flat(p.street).split(' ').filter(w => w && !TYPES.test(w)), own = words.filter(w => !TITLES.test(w) && (w.length > 2 || /\d/.test(w)));
  const house = s => normText(s).replace(/\s+/g, '').match(/\d+\p{L}?/u)?.[0] || '';
  const houses = [...normText(row.addr).matchAll(/(?<![\p{L}\d])(\d+)\s?-?(\p{L}(?!\p{L}))?/gu)].map(m => m[1] + (m[2] || ''));
  const city = flat(p.city).split(' ').filter(w => w.length > 2);
  return own.length > 0 && own.every(has) && !!house(p.house) && houses.includes(house(p.house)) && city.length > 0 && city.every(has);
}
// «Пивний магазин …» и «… (фірмовий магазин)» – не одно название: общие слова не в счёт
const COMMON = /^(магазин\S*|крамниц\S*|маркет|бар|паб|кафе|ресторан|пив\S*|розлив\S*|фірмов\S*|фирменн\S*|торгов\S*|точка|shop|store|market|bar|pub|beer)$/u;
const strip = s => normText(s).split(/[\s.,()«»"“”/-]+/).filter(w => w && !COMMON.test(w)).join(' ');
export const sameName = (p, row) => { const a = strip(p.name), b = strip(row.name); return !!a && !!b && placeNameMatches(a, b); };
export const isSure = (row, p) => !p.closed && sameName(p, row) && sameSpot(row, p);
/** Правило карты (pickPlace): другое место показываем, только если совпало название и номер дома (улицу могли переименовать) или соседний номер на той же улице */
export function nearSpot(row, p) {
  const n = +(String(p.house).match(/\d+/)?.[0] || NaN); if (!n) return false;
  const flatAddr = normText(row.addr), nums = [...flatAddr.matchAll(/(?<![\p{L}\d])(\d+)/gu)].map(m => +m[1]);
  const base = normText(row.addr).replace(/\d+/g, ' ');
  const at = (street, house) => sameSpot({ city: row.city, addr: `${base} ${street} ${house}` }, { ...p, house: String(n) });
  return nums.includes(n) ? at(p.street, n) : nums.some(x => Math.abs(x - n) <= 2) && at('', n);
}
/** «Корольова, 79»: броварня пишет без города, если почти всё в одном. Берём самый частый город карты */
export function assumeCity(rows, points) {
  const count = {}; for (const p of points) if (p.on && p.city) count[p.city] = (count[p.city] || 0) + 1;
  const list = Object.keys(count).sort((a, b) => count[b] - count[a]); if (!list.length) return rows;
  const named = r => { const t = fold(flat(r.addr)); return list.some(c => t.includes(fold(flat(c)).slice(0, 5))); };
  const parts = r => r.addr.split(',').filter(x => normText(x).split(/[\s.]+/).some(w => /^\p{L}{4,}/u.test(w) && !TYPES.test(flat(w)) && !/^(буд(инок)?|прим(іщення)?|помещение|корп(ус)?|під'?їзд|подъезд|квартира|офіс|офис|поверх|этаж)$/.test(w))).length;
  return rows.map(r => (r.city || named(r) || parts(r) > 1 ? r : { ...r, city: list[0] }));
}
export async function resolveRow(row, { apiKey, resolve = resolveLine }) {
  let found = [];
  const where = [row.city, row.addr].filter(Boolean).join(', ');
  const inHouse = async () => { // что пивное есть в этом доме
    const seen = new Map();
    for (const what of ['бар', 'магазин пива']) {
      const r = await resolve(`${what}, ${where}`, { apiKey, raw: true });
      for (const p of r.place ? [r.place] : r.candidates || []) if (!p.closed && p.drinks !== false && sameSpot(row, p)) seen.set(p.place_id, p);
    }
    return [...seen.values()];
  };
  if (row.legal) found = await inHouse();
  else { const r = await resolve(`${row.name}, ${where}`, { apiKey, raw: true }); found = r.place ? [r.place] : r.candidates || []; }
  const sure = row.legal ? [] : found.filter(p => isSure(row, p));
  if (sure.length === 1) return { key: row.key, place: sure[0], sure: true };
  const fits = p => !p.closed && (p.drinks !== false || sameName(p, row)) && (sameSpot(row, p) || (!row.legal && sameName(p, row) && nearSpot(row, p)));
  let near = found.filter(fits);
  // бар записали по-своему: подсказываем, что стоит в этом доме (✓ не ставим, выбирает человек)
  if (!near.length && !row.legal) near = await inHouse();
  // «просто адрес» предлагаем всегда: заведения может не быть в Google, а соседи по дому не то
  const house = list => list.filter(p => sameSpot(row, p)).map(p => addressFromPlace(p, row.legal ? '' : row.name)).find(Boolean);
  let address = house([...found, ...near]);
  if (!address) { const a = await resolve(where, { apiKey, raw: true }); address = house(a.place ? [a.place] : a.candidates || []); }
  const candidates = near.slice(0, 4);
  if (!address && !candidates.length) return { key: row.key, error: 'не нашли ни заведение, ни адрес' };
  return { key: row.key, ...(candidates.length && { candidates }), ...(address && { address }) };
}

/* ---------- память ---------- */
async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS report_src (client TEXT PRIMARY KEY, url TEXT, cols TEXT, auto INTEGER, ran TEXT, result TEXT)').bind().run();
  await db.prepare('CREATE TABLE IF NOT EXISTS report_links (client TEXT, k TEXT, ref TEXT, state TEXT, name TEXT, gone TEXT, PRIMARY KEY (client, k))').bind().run();
}
const json = s => { try { return JSON.parse(s); } catch { return null; } };
export async function getSource(db, client) {
  await ensure(db);
  const r = (await db.prepare('SELECT * FROM report_src WHERE client = ?1').bind(client).all()).results[0];
  return { url: r?.url || '', cols: json(r?.cols), auto: !!r?.auto, ran: r?.ran || '', result: json(r?.result) };
}
export async function saveSource(db, client, { url, cols, auto }) {
  const was = await getSource(db, client), next = { url: url ?? was.url, cols: cols === undefined ? was.cols : cols, auto: auto ?? was.auto };
  if (next.url && !sheetIdFromUrl(next.url)) return { error: 'Это не ссылка на Google-таблицу. Нужна вида https://docs.google.com/spreadsheets/d/…' };
  if (!next.url) next.auto = false;
  if (next.cols && !['name', 'address'].every(k => Number.isInteger(next.cols.cols?.[k]))) return { error: 'Выберите колонки с названием и адресом' };
  await db.prepare('INSERT INTO report_src (client, url, cols, auto) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (client) DO UPDATE SET url = ?2, cols = ?3, auto = ?4')
    .bind(client, next.url, next.cols ? JSON.stringify(next.cols) : '', next.auto ? 1 : 0).run();
  return { source: await getSource(db, client) };
}
const links = async (db, client) => (await db.prepare('SELECT k, ref, state, name, gone FROM report_links WHERE client = ?1').bind(client).all()).results;
// одним запросом: у бесплатного воркера каждый запрос к базе на счету
const putLinks = (db, client, list) => list.length && db.prepare(`INSERT OR REPLACE INTO report_links (client, k, ref, state, name, gone)
  SELECT ?1, json_extract(value, '$.k'), json_extract(value, '$.ref'), json_extract(value, '$.state'), json_extract(value, '$.name'), json_extract(value, '$.gone') FROM json_each(?2)`)
  .bind(client, JSON.stringify(list.map(x => ({ ref: '', name: '', gone: '', ...x })))).run();
const dropLinks = (db, client, keys) => keys.length && db.prepare('DELETE FROM report_links WHERE client = ?1 AND k IN (SELECT value FROM json_each(?2))').bind(client, JSON.stringify(keys)).run();

/* ---------- таблица карты ---------- */
const refOf = p => p.place_id || ['city', 'street', 'house'].map(k => normText(p[k] || '')).join('|');
async function openMap(env, cfg, auth) {
  const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sheetIdFromUrl(cfg.sheetCsvUrl), { auth });
  const { header, rows } = await sheet.read(), col = h => header.indexOf(h);
  const points = rows.map(x => { const p = Object.fromEntries(['name', 'city', 'street', 'house', 'place_id'].map(h => [h, String(x.values[col(h)] ?? '')])); return { ...p, row: x.row, on: !isOff(x.values[col('active')]), ref: refOf(p) }; }).filter(p => p.name);
  return { sheet, header, points, activeCol: col('active') };
}

/** Сравнить отчёт с картой, ничего не меняя */
export async function checkReport(env, client, cfg, { text, cols } = {}, today = kyivDay()) {
  const db = env.STATS, src = await getSource(db, client);
  let values, auth;
  if (text) {
    if (text.length > MAX_TEXT) return { error: 'Отчёт слишком большой: оставьте в файле только название и адрес.' };
    values = textToValues(text);
  }
  else {
    if (!src.url) return { error: 'Сначала вставьте ссылку на таблицу или саму таблицу текстом.' };
    const s = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sheetIdFromUrl(src.url), { gid: gidFromUrl(src.url), role: 'Читатель' });
    auth = s.auth; values = await s.readRaw();
  }
  const rep = parseReport(values, cols || (text ? null : src.cols)), base = { header: rep.header, sample: rep.sample, row: rep.row, cols: rep.cols || null };
  if (rep.need) return { ...base, need: true };
  if (values.length > rep.row + 1 + MAX_ROWS) return { error: `В отчёте больше ${MAX_ROWS} строк: возьмите период покороче.` }; // молча обрезать нельзя: конец списка сочли бы пропавшим
  const map = await openMap(env, cfg, auth); rep.rows = assumeCity(rep.rows, map.points);
  const known = new Map((await links(db, client)).map(x => [x.k, x]));
  const link = [], fresh = [], now = new Set(rep.rows.map(x => x.key)); let onMap = 0, skipped = 0;
  for (const row of rep.rows) {
    const l = known.get(row.key);
    if (l?.state === 'on') { onMap++; continue; }
    if (l?.state === 'skip') { skipped++; continue; }
    const p = map.points.find(p => p.on && sameName(p, row) && sameSpot(row, p));
    if (p) { onMap++; link.push({ key: row.key, name: row.name, ref: p.ref }); } else fresh.push({ ...row, asked: l?.state === 'ask' });
  }
  const on = [...known.values()].filter(x => x.state === 'on'), stay = new Set([...on.filter(x => now.has(x.k)), ...link].map(x => x.ref));
  // адрес в отчёте переписали другими словами: точка та же, она остаётся
  const gone = on.filter(x => !now.has(x.k) && !stay.has(x.ref) && map.points.some(p => p.on && p.ref === x.ref)).map(x => ({ key: x.k, name: x.name, since: x.gone || today }));
  const guard = !rep.rows.length || (on.length >= 5 && gone.length > on.length / 2); // пустой или обрезанный отчёт не должен снести карту
  return { ...base, total: rep.rows.length, noAddress: rep.noAddress, onMap, skipped, link, fresh: fresh.slice(0, 300), gone, guard, back: on.filter(x => now.has(x.k) && x.gone).map(x => x.k) };
}

export async function findRows(env, cfg, rows) {
  const { points } = await openMap(env, cfg), have = new Map(points.filter(p => p.place_id).map(p => [p.place_id, p.on ? 'active' : 'inactive'])), out = [];
  for (const x of (Array.isArray(rows) ? rows : []).slice(0, 6)) {
    const row = { key: String(x?.key || ''), name: cell(x?.name).slice(0, 80), city: cell(x?.city).slice(0, 60), addr: cell(x?.addr).slice(0, 160), ...((x?.legal || isLegal(x?.name)) && { legal: true }) };
    try {
      const r = await resolveRow(row, { apiKey: env.GOOGLE_PLACES_API_KEY });
      for (const p of r.place ? [r.place] : r.candidates || []) if (have.has(p.place_id)) p.existing = have.get(p.place_id);
      if (r.place?.existing === 'inactive') { r.sure = false; r.candidates = [r.place]; delete r.place; } // убрали руками: вернуть может только человек
      if (!r.sure) { // по этому адресу на карте уже кто-то есть: скорее всего, это он и записан под другим именем
        const here = points.filter(p => p.on && sameSpot(row, p)).map(({ name, city, street, house, place_id, ref }) => ({ name, city, street, house, place_id, ref, existing: 'active' }));
        if (here.length) { delete r.error; r.candidates = [...here, ...(r.candidates || []).filter(p => !here.some(h => h.place_id && h.place_id === p.place_id))]; }
      }
      out.push(r);
    } catch (e) { console.error(e); out.push({ key: row.key, error: 'сбой поиска, попробуйте ещё раз' }); }
  }
  return out;
}

/** add: [{ key, name, ref } | { key, name, placeId, type } | { key, name, address, type }] ≤10, link, ask, skip: [{ key, name }], remove: [key], dirty: предыдущая пачка уже меняла таблицу */
export async function applyReport(env, client, cfg, body, build, auth) {
  const db = env.STATS, arr = (v, n) => (Array.isArray(v) ? v : []).slice(0, n);
  await ensure(db);
  const map = await openMap(env, cfg, auth), save = [], append = [], cells = [], added = [], removed = [], failed = [];
  for (const it of arr(body.add, 10)) {
    let row = it.ref && map.points.find(p => p.on && p.ref === it.ref); // это уже есть на карте: только запомнить
    if (row) { /* ничего не меняем */ }
    else if (it.address) {
      const r = addressRow(it.address, it.type); if (r.error) { failed.push(`${it.name}: ${r.error}`); continue; } row = r.row;
    } else if (/^[A-Za-z0-9_-]{10,}$/.test(it.placeId || '')) {
      row = map.points.find(p => p.place_id === it.placeId);
      if (!row) { row = placeToRow(await placeDetails(env.GOOGLE_PLACES_API_KEY, it.placeId)); row.type = ['bar', 'shop'].includes(it.type) ? it.type : row.type; row.active = 'так'; }
    } else { failed.push(`${it.name}: нет заведения`); continue; }
    const ref = refOf(row), dup = map.points.find(p => p.ref === ref);
    if (dup && !dup.on) { cells.push({ row: dup.row, col: map.activeCol, value: 'так' }); dup.on = true; added.push(dup.name); }
    else if (!dup) { append.push(map.header.map(h => row[h] ?? '')); map.points.push({ ...row, ref, on: true }); added.push(row.name); }
    save.push({ k: it.key, ref, state: 'on', name: it.name });
  }
  save.push(...arr(body.link, 1000).map(x => ({ k: x.key, ref: x.ref, state: 'on', name: x.name })));
  for (const state of ['ask', 'skip']) save.push(...arr(body[state], 1000).map(x => ({ k: x.key, state, name: x.name })));
  const all = await links(db, client), drop = new Set(arr(body.remove, 1000)), keep = new Set([...all.filter(x => x.state === 'on' && !drop.has(x.k)), ...save].map(x => x.ref).filter(Boolean));
  for (const l of all.filter(x => drop.has(x.k) && x.state === 'on')) {
    const p = !keep.has(l.ref) && map.points.find(p => p.row && p.on && p.ref === l.ref);
    if (p) { cells.push({ row: p.row, col: map.activeCol, value: 'ні' }); p.on = false; removed.push(p.name); }
  }
  if (cells.length) await map.sheet.update(cells);
  if (append.length) await map.sheet.appendRows(append);
  await putLinks(db, client, save.filter(x => x.k)); await dropLinks(db, client, [...drop]);
  const changed = added.length + removed.length > 0;
  return { added, removed, failed, built: (changed || body.dirty === true) && body.build !== false ? await build(env, client) : false, changed };
}

/** Сам, раз в день: уверенное добавить, пропавшее больше недели убрать, остальное оставить человеку */
export async function runAuto(env, client, cfg, build, today = kyivDay()) {
  const db = env.STATS, r = await checkReport(env, client, cfg, {}, today);
  if (r.error || r.need) return { error: r.error || 'не узнали колонки: шапка отчёта изменилась' };
  if (r.guard) return { error: r.total ? `из отчёта пропало сразу ${r.gone.length} точек: ничего не трогали, проверьте таблицу` : 'отчёт пустой: ничего не трогали' };
  const todo = r.fresh.filter(x => !x.asked).slice(0, AUTO_FIND), found = todo.length ? await findRows(env, cfg, todo) : [], by = new Map(todo.map(x => [x.key, x]));
  const add = found.filter(x => x.sure).map(x => ({ key: x.key, name: by.get(x.key).name, placeId: x.place.place_id }));
  const ask = found.filter(x => !x.sure && !/^сбой/.test(x.error || '')).map(x => ({ key: x.key, name: by.get(x.key).name }));
  const old = r.gone.filter(x => Date.parse(today) - Date.parse(x.since) >= GONE_DAYS * 864e5).map(x => x.key);
  const res = await applyReport(env, client, cfg, { add, ask, link: r.link, remove: old }, build);
  const mark = (await links(db, client)).filter(x => (r.gone.some(g => g.key === x.k) && !x.gone) || r.back.includes(x.k));
  await putLinks(db, client, mark.map(x => ({ ...x, gone: x.gone ? '' : today })));
  return { added: res.added, removed: res.removed, ask: r.fresh.filter(x => x.asked).length + ask.length, left: r.fresh.filter(x => !x.asked).length - todo.length };
}
/** Cron каждый час берёт одну карту, у которой прошлый запуск был не сегодня: у бесплатного воркера 50 запросов наружу за вызов */
export async function nextAuto(db, frozen = [], today = kyivDay()) {
  await ensure(db);
  return (await db.prepare("SELECT client FROM report_src WHERE auto = 1 AND url != '' AND COALESCE(ran, '') < ?1 ORDER BY COALESCE(ran, '')").bind(today).all()).results.map(x => x.client).find(x => !frozen.includes(x)) || null;
}
export async function saveRun(db, client, result, today = kyivDay()) {
  await db.prepare('UPDATE report_src SET ran = ?2, result = ?3 WHERE client = ?1').bind(client, today, JSON.stringify(result)).run();
}
