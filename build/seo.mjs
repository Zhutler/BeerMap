// Поиск (Google и другие): карту видно, только если в client.json стоит "search": true. Остальные закрыты (noindex):
// карта, которую сделали для показа, не должна всплывать в поиске по чужому названию без ведома компании.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const plural = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
/** Города по числу точек */
const byCity = places => { const m = {}; places.forEach(p => (m[p.city] ??= []).push(p)); return Object.entries(m).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'uk')); };
const esc = s => String(s).replace(/[&<>"]/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[x]);

/** Город в заголовке – только если в нём почти все точки (от 70%). Заголовок вкладки, описание и разметка для поиска. places – точки для браузера (toClientPlace) */
export function seo(c, places, pageUrl) {
  const robots = `<meta name="robots" content="${c.search ? 'index,follow' : 'noindex'}">`;
  if (!c.search) return { title: c.texts.title, description: c.texts.subheading, head: robots, body: '' };
  const cities = byCity(places), n = places.length, bars = places.some(p => p.type === 'bar');
  const what = bars ? plural(n, 'місце', 'місця', 'місць') : plural(n, 'магазин', 'магазини', 'магазинів');
  const list = cities.slice(0, 5).map(([city]) => city).join(', ');
  const line = p => `${p.name}, ${p.street}, ${p.house}`;
  const ld = {
    '@context': 'https://schema.org', '@type': 'ItemList', name: `${c.name}: де купити`, url: pageUrl, numberOfItems: n,
    itemListElement: cities.flatMap(([, xs]) => xs).map((p, i) => ({ '@type': 'ListItem', position: i + 1, item: {
      '@type': p.type === 'bar' ? 'BarOrPub' : 'Store', name: p.name, url: `${pageUrl}?place=${p.id}`, ...(p.tel && { telephone: p.tel }),
      address: { '@type': 'PostalAddress', streetAddress: `${p.street}, ${p.house}`, addressLocality: p.city },
      geo: { '@type': 'GeoCoordinates', latitude: p.c[0], longitude: p.c[1] } } })),
  };
  return {
    title: `${c.name}: де купити${cities[0]?.[1].length >= n * 0.7 ? ` у місті ${cities[0][0]}` : ''} – адреси на карті`,
    description: `${c.name} на карті: ${n} ${what}. ${list}${cities.length > 5 ? ' та інші міста' : ''}. Найближча точка, адреси, години роботи, маршрут.`,
    head: `${robots}\n<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
    // тем, у кого нет JavaScript, и поисковикам: те же адреса обычным текстом
    body: `<noscript><h1>${esc(c.name)}: де купити</h1>${cities.map(([city, xs]) => `<h2>${esc(city)}</h2><ul>${xs.map(p => `<li>${esc(line(p))}</li>`).join('')}</ul>`).join('')}</noscript>`,
  };
}

/** robots.txt и sitemap.xml: лендинги и только открытые для поиска карты */
export function writeSearchFiles(site, base, pages = ['']) {
  const open = readdirSync(site, { withFileTypes: true }).filter(d => d.isDirectory() && existsSync(join(site, d.name, 'build.json')) && existsSync(join(site, d.name, 'index.html')))
    .map(d => d.name).filter(id => /<meta name="robots" content="index,follow">/.test(readFileSync(join(site, id, 'index.html'), 'utf8'))).sort();
  const urls = [...pages.map(p => `${base}/${p ? `${p}/` : ''}`), ...open.map(id => `${base}/${id}/`)];
  writeFileSync(join(site, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  writeFileSync(join(site, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`);
  return urls;
}
