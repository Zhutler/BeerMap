// Ссылка Google Maps → карточка заведения → строка таблицы.
// Работает и в Node, и в Cloudflare Worker (только fetch). Используется кнопкой «Додати точку».
import { placesSearch, placeDetails } from './google.mjs';
import { placeNameMatches, distanceM } from './places.mjs';

const GOOGLE_HOST = /(^|\.)(google\.[a-z.]+|goo\.gl|share\.google|g\.co|app\.goo\.gl)$/i;

/** Достаёт из (уже раскрытой) ссылки всё полезное: place_id, название, координаты, поисковую строку. */
export function parseMapsUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  const out = {};
  const q = u.searchParams;
  const pid = q.get('query_place_id') || q.get('destination_place_id') || (q.get('q') || '').match(/^place_id:(\S+)/)?.[1];
  if (pid) out.placeId = pid;
  const path = decodeURIComponent(u.pathname.replace(/\+/g, ' '));
  const name = path.match(/\/maps\/place\/([^/@]+)/)?.[1] || path.match(/\/maps\/search\/([^/@]+)/)?.[1];
  if (name && !/^place_id:/.test(name)) out.name = name.trim();
  // !3d!4d = точка самой карточки, @lat,lng = центр экрана (запасной вариант)
  const d = u.href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || path.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (d) out.near = [+d[1], +d[2]];
  const text = q.get('q') || q.get('query') || q.get('destination');
  if (!out.name && text && !/^place_id:/.test(text)) {
    const ll = text.match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/);
    if (ll) out.near ??= [+ll[1], +ll[2]]; else out.name = text.trim();
  }
  if (q.get('cid')) out.cid = q.get('cid');
  return out;
}

export const isGoogleUrl = raw => { try { return GOOGLE_HOST.test(new URL(String(raw).trim()).hostname); } catch { return false; } };

/** Раскрывает короткие ссылки (maps.app.goo.gl, share.google, g.co) до полной, проходя страницу согласия. */
export async function expandUrl(raw, { fetchImpl = fetch, maxHops = 8 } = {}) {
  let url = String(raw).trim();
  for (let i = 0; i < maxHops; i++) {
    const u = new URL(url);
    if (/^consent\.google\./.test(u.hostname) && u.searchParams.get('continue')) { url = u.searchParams.get('continue'); continue; }
    // конечная ссылка: карточка/поиск в Google Maps или поиск Google (а не короткая и не промежуточная google.com/share.google?q=код)
    const p = parseMapsUrl(url);
    const final = /(^|\.)google\.[a-z.]+$/.test(u.hostname) && /^\/(maps|search)\b/.test(u.pathname);
    if (p && (p.placeId || p.name) && final) return url;
    const r = await fetchImpl(url, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (BeerMap link resolver)', 'Accept-Language': 'uk' } });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { url = new URL(loc, url).href; continue; }
    // некоторые короткие ссылки отдают страницу с адресом внутри
    const html = r.status === 200 ? await r.text().catch(() => '') : '';
    const m = html.match(/https:\/\/www\.google\.[a-z.]+\/maps\/(?:place|search)\/[^"'\s<>\\]+/);
    return m ? m[0].replace(/&amp;/g, '&') : url;
  }
  return url;
}

const comp = (place, type) => (place.addressComponents || []).find(c => c.types?.includes(type));
const BAR_TYPES = /^(bar|pub|night_club|wine_bar|cocktail_bar|beer_garden|brewpub|brewery|restaurant|cafe|meal_takeaway|food)$/;
const SHOP_TYPES = /^(liquor_store|store|supermarket|grocery_store|convenience_store|market|food_store|shopping_mall|wholesaler)$/;

/** Тут в принципе могут продавать пиво (компьютерный магазин в том же доме – нет) */
// Магазин пива Google нередко помечает просто «store»: тогда смотрим на название
const FOOD_TYPES = /(_restaurant|_bar)$|^(bar_and_grill|gastropub|coffee_shop|diner|bistro|food_court|hotel|deli|liquor_store|supermarket|hypermarket|grocery_store|convenience_store|market|food_store)$/;
const BEER_NAME = /пив|beer|brew|хміл|хмел|кег|розлив|craft|крафт|алко|(?<!\p{L})(бар|паб|bar|pub|тап|tap)(?!\p{L})/iu;
export const sellsDrinks = (types = [], name = '') => types.some(t => BAR_TYPES.test(t) || FOOD_TYPES.test(t)) || BEER_NAME.test(name);

export function guessType(types = []) {
  if (types.some(t => SHOP_TYPES.test(t))) return types.some(t => /^(bar|pub|brewpub|beer_garden)$/.test(t)) ? 'bar' : 'shop';
  return types.some(t => BAR_TYPES.test(t)) ? 'bar' : 'shop';
}

// «Дерибасівська вул.» → «вулиця Дерибасівська»: в таблице улица с типом впереди
export function normStreet(s) {
  const m = String(s || '').match(/^(.+?)\s+(вул|вулиця|пров|провулок|просп|проспект|бульв|бульвар|пл|площа)\.?$/i);
  if (!m) return String(s || '').trim();
  const full = { 'вул': 'вулиця', 'пров': 'провулок', 'просп': 'проспект', 'бульв': 'бульвар', 'пл': 'площа' }[m[2].toLowerCase()] || m[2].toLowerCase();
  return `${full} ${m[1]}`;
}

/** Улица и номер дома из карточки Google (только текст адреса, не координаты); null, если номера в карточке нет. */
export function addressFromPlace(place) {
  const route = comp(place, 'route')?.longText;
  const num = String(comp(place, 'street_number')?.longText || '').replace(/^(будинок|буд\.?|дом|д\.)\s*/i, '').trim();
  if (!route || !num) return null;
  return { street: normStreet(route), house: num };
}

/** Карточка Places → поля строки таблицы (координаты из карточки: точка добавлена по ссылке Google). */
export function placeToRow(place) {
  const route = comp(place, 'route')?.longText;
  const num = comp(place, 'street_number')?.longText;
  const city = (comp(place, 'locality') || comp(place, 'postal_town') || comp(place, 'administrative_area_level_2') || comp(place, 'administrative_area_level_1'))?.longText || '';
  const firstPart = String(place.formattedAddress || '').split(',')[0].trim();
  const ig = /instagram\.com\/([A-Za-z0-9_.]+)/.exec(place.websiteUri || '')?.[1] || '';
  return {
    name: place.displayName?.text || '',
    type: guessType(place.types),
    city: city.replace(/^(місто|м\.)\s*/i, ''),
    street: route ? normStreet(route) : firstPart || 'без адреси',
    house: String(num || '').replace(/^(будинок|буд\.?|дом|д\.)\s*/i, '').trim() || 'б/н', // Google иногда отдаёт «будинок 3-7»
    instagram: ig,
    gmaps_url: place.googleMapsUri || '',
    place_id: place.id,
    lat: +place.location.latitude.toFixed(6),
    lng: +place.location.longitude.toFixed(6),
    address: place.formattedAddress || '',
    drinks: sellsDrinks(place.types, place.displayName?.text),
    closed: place.businessStatus === 'CLOSED_PERMANENTLY',
    country: comp(place, 'country')?.shortText || '',
  };
}

/**
 * Ссылка → { place: row } или { candidates: [row, ...] } (если по ссылке несколько похожих мест) или { error }.
 * Ошибки на украинском: их видит владелец пивоварни.
 */
export async function resolveLink(raw, { apiKey, fetchImpl = fetch, cities = [], country = 'Україна' }) {
  if (!isGoogleUrl(raw)) return { error: 'Це не посилання Google Maps. Відкрийте заклад у Google Maps, натисніть «Поділитися» і скопіюйте посилання.' };
  let full;
  try { full = await expandUrl(raw, { fetchImpl }); } catch { return { error: 'Не вдалося відкрити посилання. Перевірте, що воно скопійоване повністю.' }; }
  const p = parseMapsUrl(full) || {};
  if (p.placeId) return { place: placeToRow(await placeDetails(apiKey, p.placeId)) };
  if (!p.name) return { error: 'У посиланні немає закладу. Відкрийте саме картку закладу в Google Maps і поділіться нею.' };
  let list = (await placesSearch(apiKey, { query: p.name, near: p.near, radius: 300 })).filter(x => x.location);
  if (!list.length && !p.near) {
    // Ссылка из поиска Google (share.google): только название, без города. Ищем в городах клиента, потом по стране
    const seen = new Set();
    for (const q of [...cities.slice(0, 6).map(c => `${p.name}, ${c}`), `${p.name}, ${country}`]) {
      for (const x of await placesSearch(apiKey, { query: q })) if (x.location && !seen.has(x.id)) { seen.add(x.id); list.push(x); }
      if (list.length) break; // нашлось в ближайшем по смыслу месте: дальше не ищем
    }
    list = list.filter(x => placeNameMatches(x.displayName?.text || '', p.name));
    if (list.length === 1) return { place: placeToRow(list[0]) };
    if (list.length) return { candidates: list.slice(0, 4).map(placeToRow) };
  }
  if (!list.length) return { error: `Google не знайшов «${p.name}». Спробуйте посилання з Google Maps: картка закладу → «Поділитися».` };
  if (p.near) {
    // точка из ссылки известна: берём ближайшую карточку с тем же названием
    const ranked = list.map(x => ({ x, d: distanceM(p.near, [x.location.latitude, x.location.longitude]) })).sort((a, b) => a.d - b.d);
    const best = ranked.find(r => r.d <= 150 && placeNameMatches(r.x.displayName?.text || '', p.name)) || ranked.find(r => r.d <= 40);
    if (best) return { place: placeToRow(best.x) };
  } else if (list.length === 1 || !placeNameMatches(list[1].displayName?.text || '', p.name)) {
    return { place: placeToRow(list[0]) };
  }
  return { candidates: list.slice(0, 4).map(placeToRow) };
}

/* ---------- «Додати списком»: много строк за раз ---------- */
const HEADER = /^(назва|название|name|заклад|магазин|точка)(?!\p{L})/iu; // \b не работает с кириллицей
/** Текст из Excel/заметок → строки: по одной точке, без пустых, заголовка и повторов (до 200). */
export function parseBulk(text) {
  const seen = new Set(), out = [];
  for (let line of String(text || '').split(/\r?\n/)) {
    line = line.replace(/\t+/g, ', ').replace(/\s+/g, ' ').replace(/^[,;\s]+|[,;\s]+$/g, '');
    if (!line || seen.has(line.toLowerCase())) continue;
    if (!out.length && !seen.size && HEADER.test(line) && !/\d/.test(line)) { seen.add('#header'); continue; } // заголовок: только первая строка, без цифр
    seen.add(line.toLowerCase()); out.push(line);
    if (out.length >= 200) break;
  }
  return out;
}

/** Одна строка списка: ссылка Google Maps или «Назва, місто, адреса». Ответ как у resolveLink. */
/** raw: весь ответ Google без отбора (отчёт броварни отбирает сам: ему известен адрес) */
export async function resolveLine(line, { apiKey, fetchImpl = fetch, cities = [], raw = false }) {
  const url = String(line).match(/https?:\/\/\S+/)?.[0];
  if (url) return resolveLink(url, { apiKey, fetchImpl, cities });
  const name = line.split(',')[0].trim();
  const list = (await placesSearch(apiKey, { query: line })).filter(x => x.location);
  if (!list.length) return { error: 'Google нічого не знайшов. Додайте місто й адресу або вставте посилання Google Maps.' };
  if (raw) return { candidates: list.map(placeToRow) };
  const same = list.filter(x => placeNameMatches(x.displayName?.text || '', name));
  if (same.length === 1) return { place: placeToRow(same[0]) };
  if (list.length === 1 && !same.length) return { candidates: [placeToRow(list[0])] }; // назва інша: нехай людина підтвердить
  return { candidates: (same.length ? same : list).slice(0, 4).map(placeToRow) };
}
