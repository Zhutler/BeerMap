// «Що тут ллють» само: раз в две недели берём со страницы броварни на Untappd, что и где недавно отмечали гости.
//   node build/untappd.mjs [клиент…]   (без аргументов: все, у кого в client.json есть about.untappd)
// about.untappd: { page: "HoppyHogFamilyBrewery", names: { "название на Untappd": "название во витрине" } }
// page: имя страницы или "w/<название>/<номер>", если короткого имени у броварни нет.
// Пишем data/untappd/<клиент>.json: { page, updated, taps: [{ place, title, at }], found: [бары, которых нет на карте] }. Людей не сохраняем: только напиток, место и день.
// Бережно: один запрос за раз с паузой, координаты баров в кеше. Не ответили – остаются прошлые данные.
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const BASE = 'https://untappd.com', DIR = 'data/untappd', DAYS = 21, MAX_BEERS = 45, PAUSE = 1500;
const entities = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", '#39': "'", '#039': "'", nbsp: ' ' };
const text = s => s.replace(/<[^>]+>/g, ' ').replace(/&(#?\w+);/g, (m, e) => entities[e] ?? (/^#\d+$/.test(e) ? String.fromCodePoint(+e.slice(1)) : m)).replace(/\s+/g, ' ').trim();
const day = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });

/** Отметки со страницы: [{ beer, title, venue, venueName, at }] (без места не нужны) */
export function parseCheckins(html) {
  return html.split(/(?=<div class="item[^"]*" id="checkin_)/).slice(1).flatMap(s => {
    const line = /<p class="text"[^>]*>([\s\S]*?)<\/p>/.exec(s)?.[1] || '';
    const b = /is drinking an? <a href="(\/b\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(line), v = /\bat\s*<a href="(\/v\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(line);
    const at = /\w{3}, \d\d \w{3} \d{4} [\d:]+ \+0000/.exec(s)?.[0];
    return b && v && at ? [{ beer: b[1], title: text(b[2]), venue: v[1], venueName: text(v[2]), at: day(at) }] : [];
  });
}
/** Координаты бара: ссылка «Map» на его странице */
export function parseVenue(html) {
  const m = /google\.com\/maps\?near=(-?[\d.]+),(-?[\d.]+)/.exec(html);
  return m ? [+m[1], +m[2]] : null;
}
/** Тип и адрес заведения с его страницы: { kind, address } */
export function parseVenueCard(html) {
  const t = (/<h1>[\s\S]*?<\/h1>([\s\S]{0,1500})/.exec(html)?.[1] || '').split(/<[^>]+>/).map(text).filter(Boolean);
  return { kind: t[0] || '', address: /\($/.test(t[1] || '') ? t[1].replace(/\s*\($/, '') : '' };
}
const BEER = /\b(beer|brewery|pub|gastropub|taproom|speakeasy|liquor|wine|bottle shop)\b|(^|, )((cocktail|sports|dive|hotel|whisky|wine|karaoke|rock) )?bar\b/i, FOOD = /restaurant|steakhouse|bistro|diner|food|burger|bbq|pizza/i;
const UA = /(обл\.|м\. Київ|Україна|Ukraine|Крим|Севастополь)$/;
/** Предлагать ли владельцу: пивное место сразу, ресторан – если отмечали хотя бы в два разных дня; дома, парки и прочие шутки – нет */
export const worthAsking = ({ kind, address }, days, uaOnly = true) => !/private/i.test(kind) && (BEER.test(kind) || (FOOD.test(kind) && days >= 2)) && (!uaOnly || UA.test(address));
const meters = (a, b) => { const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r; return Math.hypot(x, y) * 6371000; };
const words = s => new Set(s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !/^(bar|pub|beer|craft|shop|бар|паб|пиво|пивний|крафт\S*|магазин)$/.test(w)));
/** Наша точка для бара с Untappd: с похожим названием до 200 м, с другим – только если это та же дверь (до 50 м: угловые дома) и точка одна */
export function matchPlace(places, name, at) {
  const w = words(name), near = places.map(p => ({ p, d: meters(p.c, at) })).filter(x => x.d <= 200).sort((a, b) => a.d - b.d);
  const same = near.find(x => [...words(x.p.name)].some(y => w.has(y)));
  if (same) return same.p;
  const door = near.filter(x => x.d <= 50);
  return door.length === 1 ? door[0].p : null;
}
/** Свежие отметки → [{ place, title, at }], по одной на напиток в точке, с последней датой */
export function toTaps(checkins, { places, venues, names = {}, today }) {
  const best = new Map(), from = day(Date.parse(today) - DAYS * 864e5);
  for (const c of checkins) {
    const p = c.at >= from && venues[c.venue] && matchPlace(places, c.venueName, venues[c.venue]); if (!p) continue;
    const title = names[c.title] || c.title, k = `${p.id}|${title}`;
    if (!(best.get(k)?.at >= c.at)) best.set(k, { place: p.id, title, at: c.at });
  }
  return [...best.values()].sort((a, b) => a.place.localeCompare(b.place) || b.at.localeCompare(a.at) || a.title.localeCompare(b.title));
}

/** Свежие места, которых нет на карте: [{ venue, name, address, c, beers, at, n }], сначала где отмечают чаще. cards: venue → { kind, address } */
export function toFound(checkins, { places, venues, cards, names = {}, today, uaOnly = true }) {
  const from = day(Date.parse(today) - DAYS * 864e5), by = new Map();
  for (const c of checkins) {
    const at = venues[c.venue]; if (!at || !cards[c.venue] || matchPlace(places, c.venueName, at)) continue;
    const f = by.get(c.venue) || { venue: c.venue, name: c.venueName, address: cards[c.venue].address, c: at, beers: new Set(), at: '', days: new Set() };
    f.beers.add(names[c.title] || c.title); f.days.add(c.at); if (c.at > f.at) f.at = c.at;
    by.set(c.venue, f);
  }
  return [...by.values()].filter(f => f.at >= from && worthAsking(cards[f.venue], f.days.size, uaOnly))
    .map(({ days, beers, ...f }) => ({ ...f, beers: [...beers].slice(0, 6), n: days.size }))
    .sort((a, b) => b.n - a.n || b.at.localeCompare(a.at) || a.venue.localeCompare(b.venue)).slice(0, 12);
}

let last = 0;
async function get(path) {
  await new Promise(r => setTimeout(r, Math.max(0, last + PAUSE - Date.now()))); last = Date.now();
  const r = await fetch(path.startsWith('http') ? path : BASE + path, { headers: { 'User-Agent': 'dekupyty/1.0 (+https://dekupyty.com)' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.text();
}
const json = f => existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;

export async function update(id, cfg, venues) {
  const { page, names } = cfg.about.untappd, today = day(Date.now());
  const map = JSON.parse(/id="map-data"[^>]*>([\s\S]*?)<\/script>/.exec(await get(`https://dekupyty.com/${id}/`))[1]);
  const home = await get(`/${page}`), list = await get(`/${page}/beer?sort=created_at_desc`);
  // сначала то, что пьют сейчас, потом новинки
  const first = parseCheckins(home), beers = [...new Set([...first.map(c => c.beer), ...[...(home + list).matchAll(/href="(\/b\/[^"/]+\/\d+)"/g)].map(m => m[1])])].slice(0, MAX_BEERS);
  const all = [...first];
  for (const b of beers) { try { all.push(...parseCheckins(await get(b)).filter(c => c.beer === b)); } catch (e) { console.log(`  ${e.message}`); } }
  const fresh = all.filter(c => c.at >= day(Date.now() - DAYS * 864e5));
  if (!all.length) throw new Error('страница без отметок: разметка изменилась или нас не пустили');
  for (const v of new Set(fresh.map(c => c.venue))) if (!(v in venues)) { try { venues[v] = parseVenue(await get(v)); } catch (e) { console.log(`  ${e.message}`); } }
  const taps = toTaps(fresh, { places: map.places, venues, names, today }), cards = {};
  for (const c of fresh) if (venues[c.venue] && !cards[c.venue] && !matchPlace(map.places, c.venueName, venues[c.venue])) { try { cards[c.venue] = parseVenueCard(await get(c.venue)); } catch (e) { console.log(`  ${e.message}`); } }
  const found = toFound(all, { places: map.places, venues, cards, names, today, uaOnly: (cfg.countries || ['UKR']).every(c => c === 'UKR') });
  writeFileSync(`${DIR}/${id}.json`, JSON.stringify({ page, updated: today, taps, found }, null, 1) + '\n');
  console.log(`${id}: отметок ${all.length}, свежих ${fresh.length}, на карте ${taps.length} в ${new Set(taps.map(t => t.place)).size} местах, новых мест ${found.length}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const ids = process.argv.length > 2 ? process.argv.slice(2) : readdirSync('clients');
  mkdirSync(DIR, { recursive: true });
  const venues = json(`${DIR}/venues.json`) || {}; let bad = 0;
  for (const id of ids) {
    const cfg = json(`clients/${id}/client.json`); if (!cfg?.about?.untappd || cfg.draft) continue;
    try { await update(id, cfg, venues); } catch (e) { bad++; console.log(`${id}: ${e.message}. Оставляем прошлые данные.`); }
  }
  writeFileSync(`${DIR}/venues.json`, JSON.stringify(Object.fromEntries(Object.entries(venues).sort(([a], [b]) => a.localeCompare(b))), null, 1) + '\n');
  if (bad) process.exitCode = 1;
}
