// Шаблон + конфиг + данные → dist/<client>/
import { seo } from './seo.mjs';
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { translit } from './places.mjs';

// Основной адрес сайта: полные ссылки для превью (og:image) и «Поділитися»
export const SITE_URL = 'https://dekupyty.com';

const TEMPLATE = 'template';
export const VENDOR = {
  leaflet: ['node_modules/leaflet/dist', ['leaflet.js', 'leaflet.css', 'images']],
  'leaflet.markercluster': ['node_modules/leaflet.markercluster/dist', ['leaflet.markercluster.js', 'MarkerCluster.css']],
  'maplibre-gl': ['node_modules/maplibre-gl/dist', ['maplibre-gl.js', 'maplibre-gl.css']],
  'maplibre-gl-leaflet': ['node_modules/@maplibre/maplibre-gl-leaflet', ['leaflet-maplibre-gl.js']],
};
const VERSION_OF = name => JSON.parse(readFileSync(join(name === 'maplibre-gl-leaflet' ? 'node_modules/@maplibre/maplibre-gl-leaflet' : `node_modules/${name}`, 'package.json'), 'utf8')).version;

// Иконка «Що поруч» по умолчанию, если у клиента нет своей
const NEAR_FALLBACK = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#26325A" stroke-width="2.5" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>');

const escHtml = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));

/** {{key}} экранируется, {{{key}}} вставляется как есть */
export function fill(tpl, vars) {
  return tpl.replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_, raw, safe) => {
    const k = raw || safe;
    if (!(k in vars)) throw new Error(`Шаблон: нет значения для {{${k}}}`);
    return raw ? String(vars[k]) : escHtml(vars[k]);
  });
}

function fontLinks(font) {
  // основной шрифт + (необязательно) шрифт заголовков font.heading: одним запросом к Google Fonts
  const fams = [font, font.heading].filter(f => f?.family && (f.googleWeights?.length || f === font.heading))
    .map(f => `family=${encodeURIComponent(f.family).replace(/%20/g, '+')}${f.googleWeights?.length ? `:wght@${f.googleWeights.join(';')}` : ''}`);
  if (!font.googleWeights?.length && !font.heading) return '';
  return `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?${fams.join('&')}&display=swap" rel="stylesheet">`;
}

function rootVars(c) {
  const k = c.colors;
  return `:root{--cream:${k.cream};--paper:${k.paper};--navy:${k.navy};--navy-2:${k.navy2};--orange:${k.orange};--gold:${k.gold};--line:${k.line};--muted:${k.muted};
  --font:'${c.font.family}', ${c.font.fallback};--font-head:${c.font.heading ? `'${c.font.heading.family}', ` : ''}'${c.font.family}', ${c.font.fallback}}`;
}

/** Компактный вид точки для браузера */
/** Короткий постоянный id точки для ссылки ?place=: латиница из названия, улицы и дома. */
export const placeSlug = p => translit(`${p.name} ${String(p.street).replace(/^(вулиця|провулок|проспект|бульвар|площа|узвіз)\s+/i, '')} ${p.house}`)
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export function toClientPlace(p, loc) {
  const o = { id: placeSlug(p), name: p.name, type: p.type, city: p.city, street: p.street, house: p.house, c: [loc.lat, loc.lng] };
  if (p.oldStreet) o.old = p.oldStreet;
  if (p.instagram) o.ig = p.instagram;
  if (p.gmapsUrl) o.gmaps = p.gmapsUrl;
  if (p.placeId) o.placeId = p.placeId;
  if (p.note) o.note = p.note;
  if (p.phone) o.tel = p.phone;
  if (p.hours) o.h = p.hours; // часы работы: [[начало, конец]] в минутах недели от неділі 00:00
  if (p.status) o.st = p.status;
  return o;
}

/** Отметки гостей с Untappd (build/untappd.mjs), только для точек и клиентов, где это включено */
function autoTaps(c) {
  const f = join('data', 'untappd', `${c.id}.json`);
  if (!c.about.taps || !c.about.untappd || !existsSync(f)) return null;
  const { page, taps } = JSON.parse(readFileSync(f, 'utf8'));
  return page === c.about.untappd.page && taps.length ? { url: `https://untappd.com/${page}`, taps } : null;
}

export function renderClient({ client: c, places, cities, mask, outDir }) {
  // id точек уникальны внутри карты (одинаковые названия по одному адресу: -2, -3)
  const seenIds = new Map();
  for (const p of places) { const n = (seenIds.get(p.id) || 0) + 1; seenIds.set(p.id, n); if (n > 1) p.id = `${p.id}-${n}`; }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // Библиотеки кладём рядом (без сторонних CDN), версия в пути для долгого кеша
  const vendorDir = 'vendor';
  for (const [name, [src, files]] of Object.entries(VENDOR)) {
    for (const f of files) cpSync(join(src, f), join(outDir, vendorDir, `${name}`, f), { recursive: true });
  }
  const vendorVersions = Object.fromEntries(Object.keys(VENDOR).map(n => [n, VERSION_OF(n)]));

  for (const f of Object.values(c.images)) if (f) cpSync(join(c.dir, f), join(outDir, f));
  // свой значок отдельной точки (client.json → markers): фирменный паб и т.п. Точки уже нет – не беда
  for (const [id, f] of Object.entries(c.markers || {})) { const p = places.find(x => x.id === id); if (p) { p.icon = f; cpSync(join(c.dir, f), join(outDir, f)); } else console.warn(`markers: точки «${id}» нет на карте`); }

  const usedCities = [...new Set(places.map(p => p.city))];
  // Город, где больше всего точек, если в конфиге не задан
  const counts = {};
  places.forEach(p => { counts[p.city] = (counts[p.city] || 0) + 1; });
  const focusCity = c.focusCity && counts[c.focusCity] ? c.focusCity : Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

  const data = {
    cfg: {
      typeLabels: c.typeLabels, cityOrder: c.cityOrder, focusCity, colors: c.colors, basemap: c.basemap,
      marker: c.marker, markerImg: { bar: c.images.markerBar || '', shop: c.images.markerShop || '' }, clusterImg: c.images.cluster || '', fontFamily: c.font.family, nearIcon: c.images.near || NEAR_FALLBACK, meIcon: c.images.me || '', trailImg: c.images.trail || '',
      // кнопка «Додати точку» (личная ссылка ?edit=): адрес воркера, если он опубликован
      filterShop: c.texts.filterShop, filterBar: c.texts.filterBar,
      about: c.about ? { title: c.about.title || 'Детальніше про компанію', button: c.about.button || '', big: c.about.view === 'big', taps: c.about.taps === true, barList: c.about.barList === true, tapsNote: c.about.tapsNote || '', auto: autoTaps(c), guests: c.about.taps === true && c.about.guests !== false, sip: c.about.sip || '🍺', lead: c.about.lead, text: c.about.text, facts: c.about.facts || [], drinksTitle: c.about.drinksTitle || 'Спробуйте наші напої' } : null,
      phoneLabel: c.texts.phoneLabel || 'Подзвонити',
      order: c.order ? { url: c.order.url, label: c.order.label || 'Замовити з доставкою' } : null,
      id: c.id, name: c.name, pageUrl: `${SITE_URL}/${c.id}/`, editApi: c.editKeyHash ? (process.env.BEERMAP_EDIT_API || '') : '',
    },
    cities: Object.fromEntries(usedCities.map(n => [n, cities[n].bbox])),
    mask,
    places,
  };
  // </script> внутри JSON сломал бы страницу
  const json = JSON.stringify(data).replace(/</g, '\\u003c');

  const s = seo(c, places, `${SITE_URL}/${c.id}/`);
  const html = fill(readFileSync(join(TEMPLATE, 'index.html'), 'utf8'), {
    ...c.texts, name: c.name,
    seoTitle: s.title, seoDescription: s.description, seoHead: s.head, seoBody: s.body,
    logo: c.images.logo, near: c.images.near || NEAR_FALLBACK,
    pageUrl: `${SITE_URL}/${c.id}/`, ogImage: `${SITE_URL}/${c.id}/${c.images.og || c.images.logo}`, // og.jpg 1200×630 (npm run og), иначе лого
    themeColor: c.colors.navy,
    logoShape: ['free', 'wide'].includes(c.logoShape) ? `logo-${c.logoShape}` : '', // «free»: лого своей формы без круга; «wide»: широкая надпись над заголовком
    vendor: vendorDir,
    fontLinks: fontLinks(c.font),
    rootVars: rootVars(c),
    css: readFileSync(join(TEMPLATE, 'app.css'), 'utf8'),
    js: readFileSync(join(TEMPLATE, 'app.js'), 'utf8'),
    data: json,
  });
  writeFileSync(join(outDir, 'index.html'), html);

  // Cloudflare Pages: страница всегда свежая, библиотеки кешируются на день
  writeFileSync(join(outDir, '_headers'), `/
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
/vendor/*
  Cache-Control: public, max-age=86400
`);
  writeFileSync(join(outDir, 'build.json'), JSON.stringify({ client: c.id, places: places.length, cities: usedCities, vendor: vendorVersions }, null, 2));
  return { html, data };
}
