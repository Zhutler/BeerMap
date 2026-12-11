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

/* ---------- області на карті: лише межі (зафарбовані області – на стартовому екрані) ---------- */
const regions = L.geoJSON(D.regions, { interactive: false, style: { color: '#1F2430', weight: 1.2, opacity: .3, fill: false } }).addTo(map);

/* ---------- броварні ---------- */
// броварні одного міста не налазять одна на одну: група-кухоль із числом, тап – наближення (на макс. зумі – віялом)
const brewLayer = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 36, spiderfyOnMaxZoom: true,
  iconCreateFunction: c => { const n = c.getChildCount(), has = c.getAllChildMarkers().some(m => m.options.client);
    return L.divIcon({ html: `<div class="bmc" data-n="${n}">${mugSvg(has, 42)}<b>${n}</b></div>`, className: '', iconSize: [42, 42], iconAnchor: [21, 21] }); } });
const brewMarkers = {};
// мітка-кухоль: у клієнтів (є своя карта) бурштиновий з піною і більший; без літер і рейтингів
const mugSvg = (has, s) => `<svg width="${s}" height="${s}" viewBox="0 0 40 40"><path d="M27 15h4a5 5 0 0 1 0 10h-4" fill="none" stroke="#1F2430" stroke-width="3.5"/><path d="M7 12h20v18a6 6 0 0 1-6 6h-8a6 6 0 0 1-6-6z" fill="${has ? '#E8912F' : '#fff'}" stroke="#1F2430" stroke-width="3.5"/><path d="M5 12a5 5 0 0 1 6-6a7 7 0 0 1 12 0a5 5 0 0 1 6 6z" fill="#fff" stroke="#1F2430" stroke-width="3.5"/></svg>`;
for (const b of D.breweries) {
  const s = b.map ? 40 : 32;
  const m = L.marker(b.c, { icon: L.divIcon({ html: `<div class="bm">${mugSvg(!!b.map, s)}</div>`, className: '', iconSize: [s, s], iconAnchor: [s / 2, s / 2] }), title: b.name, keyboard: true, zIndexOffset: b.map ? 500 : 0, client: !!b.map });
  m.bindTooltip(esc(b.name), { direction: 'top', offset: [0, -s / 2] });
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
const start = document.getElementById('start'), back = document.getElementById('back'), rtip = document.getElementById('rtip');
const mBrew = document.getElementById('mBrew'), mBars = document.getElementById('mBars');
function mode(m) {
  const brew = m === 'brew';
  mBrew.setAttribute('aria-selected', brew); mBars.setAttribute('aria-selected', !brew);
  // у режимі закладів області не зафарбовуємо: на зумі міста вся карта ставала помаранчевою
  if (brew) { map.removeLayer(barLayer); brewLayer.addTo(map); regions.addTo(map); }
  else { map.removeLayer(brewLayer); map.removeLayer(regions); barLayer.addTo(map); }
  card.hidden = true;
  // «Де випити» зі стартового екрана: одразу карта закладів по всій країні
  if (!brew && start && !start.hidden) { start.hidden = true; back.hidden = false; map.invalidateSize(); map.fitBounds(UA, { padding: [10, 10], animate: false }); }
}
mBrew.onclick = () => mode('brew');
mBars.onclick = () => mode('bars');
if (!D.bars.length) mBars.hidden = true;
mode('brew');

/* ---------- стартовий екран: тап по області → карта області ---------- */
const regBounds = id => { const b = L.latLngBounds([]); regions.eachLayer(l => { const r = l.feature.properties.id; if (r === id || D.merge[r] === id) b.extend(l.getBounds()); }); return b; };
function openRegion(id) {
  start.hidden = true; back.hidden = false; map.invalidateSize();
  map.fitBounds(regBounds(id), { padding: isMobile() ? [20, 20] : [40, 40], animate: false });
  history.replaceState(null, '', `?r=${id}`);
}
function showStart() { mode('brew'); start.hidden = false; back.hidden = true; card.hidden = true; history.replaceState(null, '', location.pathname); }
back.onclick = showStart;
start.querySelectorAll('.reg').forEach(g => {
  const name = g.getAttribute('aria-label');
  g.addEventListener('click', () => openRegion(g.dataset.id));
  g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRegion(g.dataset.id); } });
  g.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return; const r = start.querySelector('.uawrap').getBoundingClientRect(); rtip.hidden = false; rtip.style.left = `${e.clientX - r.left}px`; rtip.style.top = `${e.clientY - r.top}px`;
    const [nm, c] = name.split(': '); rtip.textContent = +c ? `${nm}: ${c} ${plural(+c, 'броварня', 'броварні', 'броварень')}` : `${nm}: поки немає`; });
  g.addEventListener('pointerleave', () => { rtip.hidden = true; });
});

// посилання на картку броварні: ?b=<id>, на область: ?r=<id>
const q = new URLSearchParams(location.search).get('b');
const qb = q && D.breweries.find(b => b.id === q);
if (qb) { start.hidden = true; back.hidden = false; map.setView(qb.c, 12, { animate: false }); openBrewery(qb); }
const qr = new URLSearchParams(location.search).get('r');
if (!qb && qr && start.querySelector(`.reg[data-id="${CSS.escape(qr)}"]`)) openRegion(qr);

window.__catalog = { map, breweries: D.breweries, bars: D.bars, brewMarkers, brewLayer, mode, openRegion, showStart };
