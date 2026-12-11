// Каталог «Крафтові броварні України». Дані вбудовані збіркою (build/catalog.mjs), геокодингу в браузері немає.
// Правила без конфлікту інтересів: без рейтингів; «Серед іншого тут наливають»; базова картка однакова в усіх.
const D = JSON.parse(document.getElementById('cat-data').textContent);
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));
const isMobile = () => matchMedia('(max-width:860px)').matches;
const REG = Object.fromEntries(D.regions.features.map(f => [f.properties.id, f.properties.name]));
const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };

const map = L.map('map', { zoomControl: !isMobile(), zoomSnap: .25, zoomDelta: .5, bounceAtZoomLimits: false, wheelPxPerZoomLevel: 120, minZoom: 4, maxZoom: 18 }).setView([48.6, 31.2], 6);
const ATTR = '&copy; <a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
try {
  if (!L.maplibreGL || !window.maplibregl) throw new Error('no maplibre');
  const gl = L.maplibreGL({ style: 'https://tiles.openfreemap.org/styles/positron', attribution: ATTR }).addTo(map).getMaplibreMap();
  const nameUk = ['coalesce', ['get', 'name:uk'], ['get', 'name']];
  gl.on('style.load', () => (gl.getStyle().layers || []).forEach(l => {
    try {
      // без закладів з підложки: лише наші; підписи українською
      if ((l['source-layer'] || '') === 'poi' || l.id.includes('poi')) { gl.setLayoutProperty(l.id, 'visibility', 'none'); return; }
      if (l.type === 'symbol' && JSON.stringify((l.layout || {})['text-field'] || '').includes('name')) gl.setLayoutProperty(l.id, 'text-field', nameUk);
    } catch (e) { /* шар без такої властивості */ }
  }));
} catch (e) { L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map); }

// поза Україною блідо, як на картах клієнтів
map.createPane('mask'); map.getPane('mask').style.zIndex = 350; map.getPane('mask').style.pointerEvents = 'none';
L.polygon([[[-85, -180], [-85, 180], [85, 180], [85, -180]], ...D.mask], { pane: 'mask', stroke: false, fillColor: '#F2ECE0', fillOpacity: .9, interactive: false }).addTo(map);
const UA = L.latLngBounds(D.mask.flat());
map.fitBounds(UA, { padding: [10, 10], animate: false });
map.setMaxBounds(UA.pad(.35));

/* ---------- області: колір за кількістю броварень (не за «крутістю») ---------- */
const maxN = Math.max(1, ...Object.values(D.counts));
const regions = L.geoJSON(D.regions, {
  style: f => { const n = D.counts[f.properties.id] || 0; return { color: '#1F2430', weight: 1, opacity: .35, fillColor: '#E8912F', fillOpacity: n ? .12 + .38 * n / maxN : .03 }; },
  onEachFeature: (f, l) => {
    const n = D.counts[f.properties.id] || 0;
    l.bindTooltip(`${esc(f.properties.name)}: ${n ? `${n} ${plural(n, 'броварня', 'броварні', 'броварень')}` : 'поки немає'}`, { sticky: true, className: 'reg-tip' });
    l.on('click', () => { if (map.getZoom() < 8) map.fitBounds(l.getBounds(), { padding: [20, 20] }); });
  },
});
const regFill = () => { const k = map.getZoom() > 8 ? .25 : 1; regions.eachLayer(l => { const n = D.counts[l.feature.properties.id] || 0; l.setStyle({ fillOpacity: (n ? .12 + .38 * n / maxN : .03) * k }); }); };
map.on('zoomend', regFill);

/* ---------- броварні ---------- */
const brewLayer = L.layerGroup();
const brewMarkers = {};
for (const b of D.breweries) {
  const html = `<div class="bm k-${b.kind}${b.map ? ' has' : ''}">${esc((b.name.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase())}</div>`;
  const s = b.map ? 40 : 34;
  const m = L.marker(b.c, { icon: L.divIcon({ html, className: '', iconSize: [s, s], iconAnchor: [s / 2, s / 2] }), title: b.name, keyboard: true, zIndexOffset: b.map ? 500 : 0 });
  m.on('click', () => openBrewery(b));
  m.addTo(brewLayer); brewMarkers[b.id] = m;
}

/* ---------- «Де випити»: заклади з карт клієнтів ---------- */
const barLayer = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 50, disableClusteringAtZoom: 15,
  iconCreateFunction: c => L.divIcon({ html: `<div class="cl">${c.getChildCount()}</div>`, className: '', iconSize: [38, 38] }) });
for (const p of D.bars) {
  L.marker(p.c, { icon: L.divIcon({ html: `<div class="pm t-${p.type}"></div>`, className: '', iconSize: [16, 16] }), title: p.name })
    .on('click', () => openBar(p)).addTo(barLayer);
}

const card = document.getElementById('card'), body = document.getElementById('cardBody');
const route = (c, placeId) => `https://www.google.com/maps/dir/?api=1&destination=${c[0]},${c[1]}${placeId ? `&destination_place_id=${encodeURIComponent(placeId)}` : ''}`;
const gone = `<div class="gone">Ваша броварня тут помилково або хочете щось виправити? <a href="${esc(D.contact)}" target="_blank" rel="noopener">Напишіть нам</a>, приберемо чи виправимо.</div>`;
function show(html) { body.innerHTML = html; card.hidden = false; card.scrollTop = 0; }
document.getElementById('cardX').onclick = () => { card.hidden = true; history.replaceState(null, '', location.pathname); };

function openBrewery(b) {
  const links = [b.ig && `<a href="https://instagram.com/${encodeURIComponent(b.ig)}" target="_blank" rel="noopener">Instagram</a>`,
    b.site && `<a href="${esc(b.site)}" target="_blank" rel="noopener">Сайт</a>`].filter(Boolean).join('');
  const where = [b.city, REG[b.region]].filter(Boolean).join(', ') + (b.founded ? ` · з ${esc(b.founded)}` : '');
  show(`<div class="kind">${esc(D.kinds[b.kind])}</div><h2>${esc(b.name)}</h2><div class="where">${esc(where)}</div>
    ${b.about ? `<p>${esc(b.about)}</p>` : ''}
    ${links ? `<div class="links">${links}</div>` : ''}
    ${b.addr ? `<div class="tap"><b>Броварня / таплум</b>${esc(b.addr)} · <a href="${route(b.c, b.placeId)}" target="_blank" rel="noopener">Маршрут</a></div>` : ''}
    ${b.map ? `<a class="buy" href="${esc(b.map)}">Де купити →</a>`
      : `<div class="soon"><b>Де купити – скоро</b><a href="/">Це ваша броварня? Покажіть гостям, де вас знайти →</a></div>`}
    ${gone}`);
  history.replaceState(null, '', `?b=${b.id}`);
}
function openBar(p) {
  // не весь асортимент: лише бренди, чиї карти є в нас
  const brands = p.brands.map(x => `<a href="/${encodeURIComponent(x.client)}/?place=${encodeURIComponent(x.place)}">${esc(x.name)}</a>`).join(', ');
  show(`<div class="kind">${p.type === 'shop' ? 'Магазин' : 'Бар / паб'}</div><h2>${esc(p.name)}</h2><div class="where">${esc([p.city, [p.street, p.house].filter(Boolean).join(', ')].filter(Boolean).join(', '))}</div>
    <p class="pour">Серед іншого тут наливають: ${brands}</p><p class="note">За даними броварень на dekupyty</p>
    <div class="links"><a href="${route(p.c, p.placeId)}" target="_blank" rel="noopener">Прокласти маршрут</a></div>`);
}

/* ---------- режими ---------- */
const mBrew = document.getElementById('mBrew'), mBars = document.getElementById('mBars');
function mode(m) {
  const brew = m === 'brew';
  mBrew.setAttribute('aria-selected', brew); mBars.setAttribute('aria-selected', !brew);
  // у режимі закладів області не зафарбовуємо: на зумі міста вся карта ставала помаранчевою
  if (brew) { map.removeLayer(barLayer); brewLayer.addTo(map); regions.addTo(map); }
  else { map.removeLayer(brewLayer); map.removeLayer(regions); barLayer.addTo(map); }
  card.hidden = true;
}
mBrew.onclick = () => mode('brew');
mBars.onclick = () => mode('bars');
if (!D.bars.length) mBars.hidden = true;
mode('brew');

// посилання на картку броварні: ?b=<id>
const q = new URLSearchParams(location.search).get('b');
const qb = q && D.breweries.find(b => b.id === q);
if (qb) { map.setView(qb.c, 12, { animate: false }); openBrewery(qb); }

window.__catalog = { map, breweries: D.breweries, bars: D.bars, brewMarkers, mode };
