// Карточки заведений в Google: для строк без place_id/gmaps_url находим place_id через Places API (New)
// и записываем его в таблицу клиента (сервисный аккаунт) и в кеш data/placeids.json.
// Координаты из Google на карту НЕ берём: только place_id для кнопки маршрута.
//
// Секреты: GOOGLE_PLACES_API_KEY (поиск), GOOGLE_SERVICE_ACCOUNT_JSON (запись в таблицу).
import { openSheet, placesSearch, placeDetails, sheetIdFromUrl } from './google.mjs';
import { addressFromPlace } from './gmaps-link.mjs';
import { normText } from './geocode/match.mjs';

export { sheetIdFromUrl };
const NOT_FOUND_RETRY_DAYS = 30;
const MAX_DISTANCE_M = 500;

/* ---------- сравнение названий (кириллица ↔ латиница) ---------- */
const TR = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia', ы: 'y', э: 'e', ъ: '', ё: 'e' };
export const translit = s => [...normText(s)].map(ch => TR[ch] ?? ch).join('');
const key = s => translit(s)
  .replace(/[^a-z0-9]/g, '')
  .replace(/kh/g, 'h').replace(/y/g, 'i').replace(/w/g, 'v'); // гонір/honir, punkraft
const STOP = /^(bar|pub|pab|shop|craft|beer|piv|piva|pivo|pivna|pivnii|pivni|zhivoho|zhivoe|the)$/; // «пива» – общее слово, не название
const words = s => normText(s).split(/[\s.,]+/).map(key).filter(w => w.length >= 3 && !STOP.test(w));

/** Название из Google совпадает с нашим: одно содержит другое, или общее значимое слово. */
export function placeNameMatches(found, ours) {
  const a = key(found), b = key(ours);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const wa = words(found), wb = words(ours);
  return wb.some(w => wa.some(v => v === w || (Math.min(v.length, w.length) >= 5 && (v.startsWith(w) || w.startsWith(v)))));
}

export function distanceM(a, b) {
  const R = 6371000, t = x => x * Math.PI / 180;
  const dLa = t(b[0] - a[0]), dLo = t(b[1] - a[1]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(a[0])) * Math.cos(t(b[0])) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Выбор карточки из ответа Places: название совпадает и рядом с нашей точкой. */
export const placeUrl = id => `https://www.google.com/maps/place/?q=place_id:${id}`;

// Номер дома из адреса карточки: «вулиця Беркоса, 26-17, Харків» → «26»; «Ігорівська 14А» → «14»; без номера → ''
export function houseCore(s) { return String(s || '').match(/^\s*(\d+)/)?.[1] || ''; }
export function cardHouse(addr) {
  const parts = String(addr || '').split(',').map(x => x.trim());
  const num = parts.slice(1).find(x => /^\d/.test(x)) || parts[0]?.match(/\s(\d+\S*)$/)?.[1] || '';
  return houseCore(num);
}
const SAME_SPOT_M = 40; // номера у нас нет («ріг …»): только карточка прямо в нашей точке
const TWIN_M = 80; // сдвоенный дом: соседний номер (30 и 32) на той же улице и не дальше 80 м
const STREET_TYPE = /^(вулиця|вул|проспект|просп|пр|бульвар|бул|провулок|пров|площа|пл|шосе|набережна|узвіз|майдан|тупик|в'їзд|улица|ул)$/;
// Улица карточки совпадает с нашей: значимое слово нашей улицы есть в адресе карточки («23 Серпня» ~ «23-го Серпня»)
export function sameStreet(street, addr) {
  const card = key(String(addr || '').split(',')[0] || '');
  const ws = normText(street || '').split(/[\s.,'’ʼ-]+/).filter(w => w.length >= 4 && !STREET_TYPE.test(w)).map(key);
  return ws.length > 0 && ws.some(w => card.includes(w));
}

export function pickPlace(places, { name, near, house, street }) {
  const reasons = [], candidates = [];
  const ours = houseCore(house);
  for (const pl of places || []) {
    const dn = pl.displayName?.text || '';
    const d = near && pl.location ? Math.round(distanceM(near, [pl.location.latitude, pl.location.longitude])) : null;
    candidates.push({ id: pl.id, name: dn, address: pl.formattedAddress || '', distanceM: d });
    if (![name].flat().some(n => placeNameMatches(dn, n))) { reasons.push(`«${dn}»: другое название`); continue; }
    if (d != null && d > MAX_DISTANCE_M) { reasons.push(`«${dn}»: ${d} м от нашей точки`); continue; }
    // Сеть магазинов: рядом другой магазин той же сети или карточка без адреса. Берём только тот же дом
    // (Дім Пива, 14.12: Велика Панасівська получила карточку с Беркоса, Волонтерська – с Іллінської).
    if (house !== undefined) {
      const theirs = cardHouse(pl.formattedAddress);
      const twin = ours && theirs && Math.abs(+theirs - +ours) <= 2 && d != null && d <= TWIN_M && sameStreet(street, pl.formattedAddress);
      if (ours ? theirs !== ours && !twin : !(d != null && d <= SAME_SPOT_M)) { reasons.push(`«${dn}»: другой дом (${pl.formattedAddress || 'без адреса'})`); continue; }
    }
    return { id: pl.id, name: dn, address: pl.formattedAddress || '' };
  }
  return { reasons, candidates: candidates.slice(0, 3) };
}

async function writePlaceIds(saJson, spreadsheetId, rows) {
  const sheet = await openSheet(saJson, spreadsheetId);
  const col = (await sheet.readHeader()).indexOf('place_id'); // колонка place_id ищется по заголовку
  if (col < 0) throw new Error('в таблице нет колонки place_id');
  await sheet.update(rows.map(x => ({ row: x.row, col, value: x.placeId })));
}

/**
 * Для активных строк без place_id/gmaps_url ищет карточку и проставляет p.placeId.
 * cache: data/placeids.json (мутируется). Возвращает { found, notFound, written, errors }.
 */
export async function fillPlaceIds({ client, places, located, cities, cache, env = process.env, log = () => {} }) {
  const apiKey = env.GOOGLE_PLACES_API_KEY;
  const res = { found: [], notFound: [], written: 0, errors: [] };
  const today = new Date().toISOString().slice(0, 10);
  const ck = p => `${client.id}|${p.name}|${p.city}|${p.street}|${p.house}`.toLowerCase();

  // одна карточка – одна точка: карточка, которая уже стоит у другой строки, второй не достаётся
  const used = new Set(places.map(p => p.placeId).filter(Boolean));
  for (const p of places) {
    if (p.placeId || p.gmapsUrl) continue;
    const k = ck(p), hit = cache[k];
    if (hit?.placeId && !used.has(hit.placeId) && (!houseCore(p.house) || cardHouse(hit.address) === houseCore(p.house))) {
      p.placeId = hit.placeId; used.add(hit.placeId); res.found.push({ p, ...hit, fromCache: true }); continue;
    }
    if (hit?.placeId) delete cache[k]; // старое правило дало карточку чужого дома: ищем заново
    if (!apiKey) continue;
    if (hit?.notFound && (Date.now() - Date.parse(hit.at)) / 864e5 < NOT_FOUND_RETRY_DAYS) { res.notFound.push({ p, reasons: [hit.reason], candidates: hit.candidates || [] }); continue; }
    const loc = located.get(p);
    try {
      const list = await placesSearch(apiKey, { query: `${p.name}, ${p.street} ${p.house}, ${p.city}`, bbox: cities[p.city].bbox, fields: ['id', 'displayName', 'formattedAddress', 'location'] });
      // client.googleNames: под какими ещё названиями бренд стоит в Google («Dom piva», «Будинок пива»)
      const pick = pickPlace(list.filter(x => !used.has(x.id)), { name: [p.name, ...(client.googleNames || [])], near: loc && [loc.lat, loc.lng], house: p.house, street: p.street });
      if (pick.id) {
        used.add(pick.id);
        p.placeId = pick.id;
        cache[k] = { placeId: pick.id, googleName: pick.name, address: pick.address, at: today, newInSheet: true };
        res.found.push({ p, ...cache[k] });
        log(`  ✓ карточка: ${p.name} → «${pick.name}», ${pick.address}`);
      } else {
        const reason = pick.reasons.length ? pick.reasons.slice(0, 2).join('; ') : 'ничего не найдено';
        cache[k] = { notFound: true, reason, candidates: pick.candidates, at: today };
        res.notFound.push({ p, reasons: [reason], candidates: pick.candidates });
        log(`  ✗ карточка: ${p.name}: ${reason}`);
      }
    } catch (e) { res.errors.push(`${p.name}: ${e.message}`); }
  }

  // Новые place_id записываем в таблицу клиента
  const toWrite = res.found.filter(x => cache[ck(x.p)]?.newInSheet).map(x => ({ row: x.p.row, placeId: x.placeId, k: ck(x.p) }));
  const sid = sheetIdFromUrl(client.sheetCsvUrl);
  if (toWrite.length && env.GOOGLE_SERVICE_ACCOUNT_JSON && sid) {
    try {
      await writePlaceIds(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid, toWrite);
      toWrite.forEach(x => { delete cache[x.k].newInSheet; });
      res.written = toWrite.length;
      log(`  Таблица: записано place_id для ${toWrite.length} строк`);
    } catch (e) { res.errors.push(e.message); }
  }
  return res;
}

/* ---------- «б/н» → номер дома из карточки Google ---------- */
// Точку нашли по названию, а номера дома в таблице нет («б/н» или пусто): берём улицу и номер из уже найденной
// карточки Google (только текст адреса; координаты остаются наши) и дописываем в таблицу клиента.
// Кеш в data/placeids.json по ключу «addr|<place_id>»: карточку спрашиваем один раз; без номера повторяем через 30 дней.
export const NO_HOUSE = /^(б\/н|бн|без номера|-|)$/i;

export async function fillAddresses({ client, places, cache, env = process.env, details = placeDetails, log = () => {} }) {
  const apiKey = env.GOOGLE_PLACES_API_KEY;
  const res = { filled: [], errors: [] };
  const today = new Date().toISOString().slice(0, 10);
  for (const p of places) {
    if (!p.placeId || !NO_HOUSE.test(String(p.house || '').trim())) continue;
    const k = `addr|${p.placeId}`;
    let hit = cache[k];
    const stale = hit?.none && (Date.now() - Date.parse(hit.at)) / 864e5 >= NOT_FOUND_RETRY_DAYS;
    if ((!hit || stale) && apiKey) {
      try {
        const a = addressFromPlace(await details(apiKey, p.placeId, ['id', 'addressComponents']));
        hit = cache[k] = a ? { ...a, at: today } : { none: true, at: today };
      } catch (e) { res.errors.push(`${p.name}: ${e.message}`); continue; }
    }
    if (!hit?.house) continue;
    res.filled.push({ p, from: `${p.street}, ${p.house || '—'}`, street: hit.street, house: hit.house });
    log(`  ✓ адрес из карточки: ${p.name}: ${p.street}, ${p.house || '—'} → ${hit.street}, ${hit.house}`);
    p.street = hit.street; p.house = hit.house;
  }
  const sid = sheetIdFromUrl(client.sheetCsvUrl);
  if (res.filled.length && env.GOOGLE_SERVICE_ACCOUNT_JSON && sid) {
    try {
      const sheet = await openSheet(env.GOOGLE_SERVICE_ACCOUNT_JSON, sid);
      const header = await sheet.readHeader(), sc = header.indexOf('street'), hc = header.indexOf('house');
      if (sc < 0 || hc < 0) throw new Error('в таблице нет колонок street/house');
      await sheet.update(res.filled.flatMap(x => [{ row: x.p.row, col: sc, value: x.street }, { row: x.p.row, col: hc, value: x.house }]));
      log(`  Таблица: адреса из карточек Google для ${res.filled.length} строк`);
    } catch (e) { res.errors.push(e.message); }
  }
  return res;
}
