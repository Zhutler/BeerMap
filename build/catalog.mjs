// Каталог «Крафтові броварні України»: dist/brovarni/ (публикуется как dekupyty.com/brovarni/).
//   node build/catalog.mjs [--csv catalog/breweries.csv] [--clients id1,id2] [--out dist/brovarni]
// Броварни: catalog/breweries.csv. Слой «Де випити»: точки с уже собранных карт клиентов (dist/<id>/index.html),
// только тех, кто согласился (client.json: "catalog": true; --clients для тестов). Правила: CLAUDE.md, раздел «Каталог».
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { listClients, loadClient } from './config.mjs';
import { translit } from './places.mjs';
import { parseNumber, parseInstagram, parseActive } from './sheet.mjs';
import { fill, SITE_URL, VENDOR } from './render.mjs';
import { buildMask } from './mask.mjs';

export const KINDS = { brewery: 'Броварня', meadery: 'Медоварня', cidery: 'Сидрерня' };
const KIND_ALIASES = { brewery: 'brewery', 'броварня': 'brewery', 'пивоварня': 'brewery', meadery: 'meadery', 'медоварня': 'meadery', cidery: 'cidery', 'сидрерня': 'cidery', 'сидродельня': 'cidery' };
export const COLUMNS = ['name', 'kind', 'city', 'address', 'lat', 'lng', 'place_id', 'instagram', 'site', 'founded', 'about', 'client', 'active'];
const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
export const slug = s => translit(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

/** CSV броварен → { breweries, errors }. Без координат броварню не показываем (нечего ставить на карту). */
export function parseCatalog(text) {
  const rows = parse(String(text).replace(/^﻿/, ''), { columns: h => h.map(x => clean(x).toLowerCase()), skip_empty_lines: true, relax_column_count: true });
  const breweries = [], errors = [], seen = new Set();
  rows.forEach((r, i) => {
    const row = i + 2, name = clean(r.name);
    if (!name) return;
    if (!parseActive(r.active)) return; // попросили убрать: active = ні
    const kind = KIND_ALIASES[clean(r.kind).toLowerCase()] || 'brewery';
    const lat = parseNumber(r.lat), lng = parseNumber(r.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) { errors.push({ row, name, msg: 'нет lat/lng' }); return; }
    let id = slug(`${name} ${clean(r.city)}`); while (seen.has(id)) id += '-2'; seen.add(id);
    const site = clean(r.site);
    breweries.push({
      id, name, kind, city: clean(r.city), addr: clean(r.address), c: [lat, lng],
      placeId: clean(r.place_id), ig: parseInstagram(r.instagram),
      site: /^https?:\/\//i.test(site) ? site : site ? `https://${site}` : '',
      founded: clean(r.founded), about: clean(r.about).slice(0, 600), client: clean(r.client),
    });
  });
  return { breweries, errors };
}

/** Точка внутри (Multi)Polygon: луч вправо, lng/lat. */
function inRing([lat, lng], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPolygon = (pt, poly) => inRing(pt, poly[0]) && !poly.slice(1).some(h => inRing(pt, h));
export function regionOf(pt, regions) {
  for (const f of regions.features) {
    const g = f.geometry, polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    if (polys.some(p => inPolygon(pt, p))) return f.properties.id;
  }
  return '';
}

/** Данные уже собранной карты клиента (то, что видит гость). */
export function readClientMap(id, dist = 'dist') {
  const f = join(dist, id, 'index.html');
  if (!existsSync(f)) return null;
  const m = readFileSync(f, 'utf8').match(/<script id="map-data" type="application\/json">([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
}

const norm = s => translit(String(s ?? '')).replace(/[^a-z0-9]+/g, '');
/** Слой «Де випити»: один заклад с нескольких карт = одна точка со списком брендов. */
export function barsFromClients(clients) {
  const byKey = new Map();
  for (const { id, name, places } of clients) {
    for (const p of places) {
      const key = p.placeId || `${norm(p.name)}|${norm(p.city)}|${norm(p.street)}|${norm(p.house)}`;
      let b = byKey.get(key);
      if (!b) {
        b = { id: '', name: p.name, type: p.type, city: p.city, street: p.street, house: p.house, c: p.c, brands: [] };
        if (p.placeId) b.placeId = p.placeId;
        if (p.h) b.h = p.h;
        byKey.set(key, b);
      }
      if (!b.brands.some(x => x.client === id)) b.brands.push({ name, client: id, place: p.id });
    }
  }
  const bars = [...byKey.values()];
  const seen = new Set();
  for (const b of bars) { let id = slug(`${b.name} ${b.city} ${b.street} ${b.house}`); while (seen.has(id)) id += '-2'; seen.add(id); b.id = id; b.brands.sort((a, z) => a.name.localeCompare(z.name, 'uk')); }
  return bars.sort((a, z) => a.name.localeCompare(z.name, 'uk'));
}

/** Кто из клиентов отдаёт точки в каталог: согласие в client.json (или явный список для тестов). */
export function catalogClients(explicit) {
  const ids = explicit ?? listClients().filter(id => { try { return loadClient(id).catalog === true; } catch { return false; } });
  return ids.map(id => { const c = loadClient(id); return { id, name: c.name }; });
}

export function buildCatalog({ breweries, regions, clients, outDir, dist = 'dist', launched = false }) {
  // кнопка «Де купити»: только если у клиента реально собрана карта
  const maps = new Map();
  for (const b of breweries) if (b.client && readClientMap(b.client, dist)) maps.set(b.client, `/${b.client}/`);
  const counts = {};
  const list = breweries.map(b => {
    const region = regionOf(b.c, regions);
    counts[region] = (counts[region] || 0) + 1;
    const { client, ...rest } = b;
    return { ...rest, region, map: maps.get(client) || '' };
  }).sort((a, z) => a.name.localeCompare(z.name, 'uk')); // по алфавиту, не по оплате
  const withPlaces = clients.map(c => ({ ...c, places: readClientMap(c.id, dist)?.places || [] })).filter(c => c.places.length);
  const bars = barsFromClients(withPlaces);
  const data = { breweries: list, bars, regions, counts, kinds: KINDS, mask: buildMask(['UKR']), contact: 'https://t.me/Zhuuk', siteUrl: SITE_URL };
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const [name, [src, files]] of Object.entries(VENDOR)) for (const f of files) cpSync(join(src, f), join(outDir, 'vendor', name, f), { recursive: true });
  const html = fill(readFileSync('catalog/index.html', 'utf8'), {
    robots: launched ? 'index,follow' : 'noindex,nofollow',
    pageUrl: `${SITE_URL}/brovarni/`, vendor: 'vendor',
    total: String(list.length),
    css: readFileSync('catalog/app.css', 'utf8'), js: readFileSync('catalog/app.js', 'utf8'),
    data: JSON.stringify(data).replace(/</g, '\\u003c'),
  });
  writeFileSync(join(outDir, 'index.html'), html);
  writeFileSync(join(outDir, '_headers'), '/\n  Cache-Control: no-cache\n/vendor/*\n  Cache-Control: public, max-age=86400\n');
  return { html, data };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const csv = arg('--csv') || 'catalog/breweries.csv';
  const out = arg('--out') || 'dist/brovarni';
  const { breweries, errors } = parseCatalog(readFileSync(csv, 'utf8'));
  for (const e of errors) console.log(`  ✗ каталог, строка ${e.row} ${e.name}: ${e.msg}`);
  if (!breweries.length) { console.log('Каталог пуст: пропускаю'); process.exit(0); }
  const regions = JSON.parse(readFileSync('data/regions/UKR-oblasts.geojson', 'utf8'));
  const clients = catalogClients(arg('--clients')?.split(',').filter(Boolean));
  const { data } = buildCatalog({ breweries, regions, clients, outDir: out });
  console.log(`Готово: ${out} (броварень ${data.breweries.length}, з картою ${data.breweries.filter(b => b.map).length}; закладів ${data.bars.length} з карт ${clients.map(c => c.id).join(', ') || '–'})`);
}
