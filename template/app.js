/* Карта «Де купити». Все координаты готовы на этапе сборки: в браузере геокодинга нет. */
(() => {
const D = JSON.parse(document.getElementById('map-data').textContent);
const { cfg, cities, mask } = D;
const PLACES = D.places; // {name,type,city,street,house,old,ig,gmaps,placeId,note,tel,c:[lat,lng]}
const TYPE_LABEL = cfg.typeLabels;
const CITY_ORDER = cfg.cityOrder;
// ?city=Львів у посиланні (QR на фестивалі): карта одразу відкривається на цьому місті
const URL_CITY = (() => {
  const q = (new URLSearchParams(location.search).get('city') || '').trim().toLowerCase();
  return q ? [...new Set(D.places.map(p => p.city))].find(c => c.toLowerCase() === q) || null : null;
})();
const FOCUS_CITY = URL_CITY || cfg.focusCity;
const C = cfg.colors;
// ?embed=1: карта вставлена на сайт пивоварні (iframe): без власної шапки з лого
const EMBED = new URLSearchParams(location.search).has('embed');
if (EMBED) document.documentElement.classList.add('embed');

const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));

/* ---------- mobile helpers ---------- */
const isMobile = () => matchMedia('(max-width:760px)').matches;
const PEEK = 92;
// відступи для fitBounds: на телефоні знизу шторка, зверху плашка з лого (у вбудованій карті плашки немає)
const pad = n => isMobile() ? { paddingTopLeft: [20, EMBED ? 20 : 70], paddingBottomRight: [20, PEEK + 30] } : { padding: [n, n] };

/* ---------- map ---------- */
// markercluster не дружить із дробовим зумом: тільки цілі рівні
// bounceAtZoomLimits: false: щипком не «провалюємось» далі країни; wheelPxPerZoomLevel 120: один рух колеса = один
// рівень (а не 2–4 одразу: картинка стискалась у 4–16 разів і лишала жовтий прямокутник на тлі)
// Сторінка бармена (?bar=ключ): тільки список кранів, без карти і її важкої підкладки
const BAR_PAGE = !!(cfg.editApi && cfg.about && cfg.about.taps) && /[?&]bar=/.test(location.search);
if (BAR_PAGE) document.documentElement.classList.add('barpage');
const map = L.map('map', { zoomControl: true, attributionControl: true, zoomSnap: 1, zoomDelta: 1, worldCopyJump: false, bounceAtZoomLimits: false, wheelPxPerZoomLevel: 120 }).setView([48.5, 31], 6);
const ATTR = '&copy; <a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
function useOsmFallback() { L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map); }
// Прибираємо всі заклади з підложки й перефарбовуємо під бренд
function brandStyle(gl) {
  const st = gl.getStyle(); if (!st) return;
  const B = cfg.basemap;
  const nameExpr = ['coalesce', ['get', 'name:uk'], ['get', 'name']];
  st.layers.forEach(l => {
    const id = l.id.toLowerCase(), src = (l['source-layer'] || '').toLowerCase();
    try {
      if (src === 'poi' || id.includes('poi')) { gl.setLayoutProperty(l.id, 'visibility', 'none'); return; }
      if (l.type === 'background') gl.setPaintProperty(l.id, 'background-color', B.background);
      if (l.type === 'fill' && (src === 'water' || id.includes('water'))) gl.setPaintProperty(l.id, 'fill-color', B.water);
      if (l.type === 'fill' && (src === 'park' || id.includes('park') || id.includes('wood') || id.includes('grass'))) gl.setPaintProperty(l.id, 'fill-color', B.park);
      if (l.type === 'fill' && id.includes('building')) gl.setPaintProperty(l.id, 'fill-color', B.building);
      if (l.type === 'symbol') {
        const tf = JSON.stringify((l.layout || {})['text-field'] || '');
        if (tf.includes('name')) { gl.setLayoutProperty(l.id, 'text-field', nameExpr); gl.setPaintProperty(l.id, 'text-color', B.label); }
      }
    } catch (e) { /* шар без такої властивості */ }
  });
}
// Колесом карта віддаляється анімацією: Leaflet стискає вже намальовану картинку вдвічі, і по краях видно голе тло
// (у Гоніра яскраво-жовтий прямокутник). Тому малюємо підложку з запасом (на компʼютері, де є колесо) і маску з
// великим запасом (це один полігон, дешево), а тло під картою кольору підложки, а не бренду.
// Запас лише там, де карту малює відеокарта: програмний WebGL (слабкі ноутбуки, машини перевірок) з ним гальмує.
function softwareGL() {
  try {
    const g = document.createElement('canvas').getContext('webgl'); if (!g) return true;
    const ext = g.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? String(g.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    g.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|software|basic render/i.test(r);
  } catch (e) { return true; }
}
// Віддалили карту, а плитки нового масштабу ще качаються й розбираються: навколо старого кадру порожньо 1–2 секунди.
// Тому, поки карта стоїть, готуємо їх заздалегідь і кладемо в кеш самої maplibre (браузерного кешу мало: довгий саме
// розбір). Внутрішні поля maplibre 4.7.1, версію закріплено; зміниться – просто не буде запасу, карта працює як раніше.
let warmRun = 0;
async function warmZoomOut(gl) {
  if (navigator.connection && navigator.connection.saveData) return;
  const run = ++warmRun;
  try {
    const sc = gl.style.sourceCaches.openmaptiles, src = sc._source, any = Object.values(sc._tiles)[0]; if (!any) return;
    const Tile = any.constructor, Id = any.tileID.constructor, want = [];
    const { lat, lng } = map.getCenter(), box = gl.getContainer(), w = box.clientWidth / 1024, h = box.clientHeight / 1024;
    const levels = matchMedia('(hover:hover) and (pointer:fine)').matches ? 2 : 1; // колесом крутять швидко
    for (let k = 1; k <= levels; k++) {
      const z = map.getZoom() - 1 - k; if (z + 1 < map.getMinZoom()) break;
      if (z >= src.maxzoom) continue; // та сама плитка, що вже на екрані
      const n = 2 ** z, cx = (lng + 180) / 360 * n, cy = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
      const level = [];
      for (let x = Math.max(0, Math.floor(cx - w)); x <= Math.min(n - 1, Math.floor(cx + w)); x++)
        for (let y = Math.max(0, Math.floor(cy - h)); y <= Math.min(n - 1, Math.floor(cy + h)); y++) level.push({ id: new Id(z, 0, z, x, y), d: Math.hypot(x + .5 - cx, y + .5 - cy) });
      want.push(...level.sort((a, b) => a.d - b.d).map(t => t.id)); // від центру до країв
    }
    const next = async () => {
      for (let id; run === warmRun && (id = want.shift());) {
        if (sc._tiles[id.key] || sc._cache.has(id)) continue;
        const t = new Tile(id, src.tileSize * id.overscaleFactor());
        await src.loadTile(t);
        if (gl.style && t.hasData() && !sc._tiles[id.key] && !sc._cache.has(id)) sc._cache.add(id, t, t.getExpiryTimeout()); else src.unloadTile(t);
      }
    };
    await Promise.all([next(), next(), next()]);
  } catch (e) { /* без запасу: карта працює, лише віддалення з паузою */ }
}
const WHEEL_PAD = matchMedia('(hover:hover) and (pointer:fine)').matches && !softwareGL() ? 0.5 : 0.15;
document.getElementById('map').style.background = cfg.basemap.background;
try {
  if (BAR_PAGE) throw null;
  if (!L.maplibreGL || !window.maplibregl) throw new Error('no maplibre');
  const base = L.maplibreGL({ style: 'https://tiles.openfreemap.org/styles/positron', attribution: ATTR, padding: WHEEL_PAD }).addTo(map);
  const gl = base.getMaplibreMap();
  gl.on('style.load', () => brandStyle(gl));
  gl.on('error', e => console.warn('map style', e && e.error && e.error.message));
  gl.on('idle', () => warmZoomOut(gl));
} catch (e) { if (!BAR_PAGE) useOsmFallback(); }
map.setMaxZoom(19);

/* ---------- маркери ---------- */
// Форми маркера (client.json → marker.shape): кришка від пляшки, бджолина сота, крапля меду, медова сота.
// Або своя картинка клієнта (images.markerBar / images.markerShop): тоді форма не потрібна, шаблон не змінюється.
const SHAPES = {
  cap() { // зубчасте коло
    let d = ''; const n = 21, R = 18, r = 15.2;
    for (let i = 0; i <= n * 2; i++) { const a = i * Math.PI / n; const rr = i % 2 ? r : R; d += (i ? 'L' : 'M') + (19 + rr * Math.cos(a)).toFixed(2) + ' ' + (19 + rr * Math.sin(a)).toFixed(2); }
    return { outer: `${d}Z`, cx: 19, cy: 19, r: 10.5 };
  },
  hex() { // шестикутник «сота», вершиною вгору
    let d = '';
    for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i - Math.PI / 2; d += (i ? 'L' : 'M') + (19 + 17.5 * Math.cos(a)).toFixed(2) + ' ' + (19 + 17.5 * Math.sin(a)).toFixed(2); }
    return { outer: `${d}Z`, cx: 19, cy: 19, r: 10.5 };
  },
  drop() { // крапля: гострий верх, кругле дно
    return { outer: 'M19 1.5C19 1.5 5.5 15.5 5.5 23.5a13.5 13.5 0 0 0 27 0C32.5 15.5 19 1.5 19 1.5Z', cx: 19, cy: 23.5, r: 9.5 };
  },
};
// Медова сота: глянцева шестикутна комірка; колір обідка = тип закладу (магазин / бар)
function honeySvg(ring, st) {
  const hex = r => { let d = ''; for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i - Math.PI / 2; d += (i ? 'L' : 'M') + (19 + r * Math.cos(a)).toFixed(2) + ' ' + (19 + r * Math.sin(a)).toFixed(2); } return d + 'Z'; };
  return `<svg class="cap"${st} viewBox="0 0 38 38">
    <defs><linearGradient id="honey-g" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#FFC21A"/><stop offset=".55" stop-color="#F7A400"/><stop offset="1" stop-color="#EE8A00"/></linearGradient></defs>
    <path d="${hex(18.2)}" fill="${ring}" stroke-linejoin="round"/>
    <path d="${hex(14.6)}" fill="url(#honey-g)" stroke="#E36A00" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M10.2 17.5c1.4-4.2 4.6-7 8.8-8.1" fill="none" stroke="#FFE08A" stroke-width="1.6" stroke-linecap="round" opacity=".9"/>
    <ellipse cx="14.6" cy="13.8" rx="2.6" ry="1.5" transform="rotate(-35 14.6 13.8)" fill="#fff"/>
    <ellipse cx="12.4" cy="18.2" rx="1" ry=".7" fill="#fff"/>
    <ellipse cx="25.6" cy="23.6" rx="1.4" ry=".8" transform="rotate(-35 25.6 23.6)" fill="#fff" opacity=".9"/></svg>`;
}
function markerSvg(type, size, own) { // own: свій значок точки (client.json → markers)
  const M = cfg.marker, fill = M.colors[type] || C.navy;
  const st = size ? ` style="width:${size}px;height:${size}px"` : '';
  const img = own || cfg.markerImg[type] || cfg.markerImg.bar || cfg.markerImg.shop;
  if (img) return `<img class="cap" src="${esc(img)}" alt=""${st}>`;
  if (M.shape === 'honey') return honeySvg(fill, st);
  const g = (SHAPES[M.shape] || SHAPES.cap)();
  const fs = (M.text || '').length > 2 ? 8.5 : 10.5;
  return `<svg class="cap"${st} viewBox="0 0 38 38"><path d="${g.outer}" fill="${fill}" stroke="${C.gold}" stroke-width="1.6" stroke-linejoin="round"/>
    <circle cx="${g.cx}" cy="${g.cy}" r="${g.r}" fill="${C.cream}"/>
    <text x="${g.cx}" y="${g.cy + fs * 0.38}" text-anchor="middle" font-family="${esc(cfg.fontFamily)},Arial" font-weight="900" font-size="${fs}" fill="${fill}">${esc(M.text)}</text></svg>`;
}
const icon = type => L.divIcon({ html: markerSvg(type), className: '', iconSize: [38, 38], iconAnchor: [19, 19], popupAnchor: [0, -18] });
const ownIcon = src => L.divIcon({ html: markerSvg('', 48, src), className: '', iconSize: [48, 48], iconAnchor: [24, 24], popupAnchor: [0, -23] });

// Значок групи точок: кружок з числом або своя картинка клієнта (images.cluster), число зверху
function clusterHtml(n) {
  if (!cfg.clusterImg) return `<div class="cluster">${n}</div>`;
  return `<div class="cluster img"><img src="${esc(cfg.clusterImg)}" alt=""><b>${n}</b></div>`;
}
const cluster = L.markerClusterGroup({
  // maxClusterRadius 60: значок 46px, при 45 соседние кластеры налезали друг на друга (Одеса, зум 11)
  showCoverageOnHover: false, maxClusterRadius: 60, disableClusteringAtZoom: 15, spiderfyOnMaxZoom: true,
  iconCreateFunction: c => L.divIcon({ html: clusterHtml(c.getChildCount()), className: '', iconSize: [46, 46] }),
});
map.addLayer(cluster);
// markercluster групує «жадібно», тож сусідні значки інколи налазять один на одного (Luchan, Луцьк, зум 13; те саме, коли
// власник додає магазин поруч). Розсуваємо лише картинки на кілька пікселів (margin): координати й маршрути не змінюються.
const MAX_NUDGE = 22;
function spreadIcons() {
  const items = [];
  cluster._featureGroup.eachLayer(m => {
    const el = m._icon; if (!el) return; // у групи іконка лежить у _iconObj
    const o = (m._iconObj || m.options.icon).options, size = L.point(o.iconSize), a = o.iconAnchor ? L.point(o.iconAnchor) : size.divideBy(2);
    items.push({ el, a, r: size.x / 2, p: map.latLngToLayerPoint(m.getLatLng()), d: L.point(0, 0) });
  });
  if (map.getZoom() < 15 && !cluster._spiderfied) for (let k = 0; k < 12; k++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const A = items[i], B = items[j], v = B.p.add(B.d).subtract(A.p.add(A.d)), need = A.r + B.r;
      const ox = need - Math.abs(v.x), oy = need - Math.abs(v.y);
      if (ox <= 2 || oy <= 2) continue;
      const push = ox < oy ? L.point((v.x < 0 ? -1 : 1) * ox / 2, 0) : L.point(0, (v.y < 0 ? -1 : 1) * oy / 2);
      A.d = A.d.subtract(push); B.d = B.d.add(push); moved = true;
    }
    if (!moved) break;
  }
  const lim = x => Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, Math.round(x)));
  items.forEach(({ el, a, d }) => { el.style.marginLeft = `${lim(d.x) - a.x}px`; el.style.marginTop = `${lim(d.y) - a.y}px`; });
}
let spreadTimer = null;
const spreadSoon = () => { clearTimeout(spreadTimer); spreadTimer = setTimeout(spreadIcons, 60); };
cluster.on('animationend layeradd', spreadSoon);
map.on('moveend zoomend', spreadSoon);

/* ---------- обрізка карти: показуємо лише країни, де продається ---------- */
map.createPane('mask'); map.getPane('mask').style.zIndex = 350; map.getPane('mask').style.pointerEvents = 'none';
const WORLD = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
const maskRenderer = L.svg({ pane: 'mask', padding: 1 });
L.polygon([WORLD, ...mask], { pane: 'mask', renderer: maskRenderer, stroke: false, fillColor: C.cream, fillOpacity: .93, interactive: false }).addTo(map);
mask.forEach(r => L.polygon(r, { pane: 'mask', renderer: maskRenderer, color: C.gold, weight: 2, fill: false, interactive: false }).addTo(map));
const COUNTRY_BOUNDS = L.latLngBounds(mask.flat());
map.options.maxBoundsViscosity = 1;
function lockView() {
  const mob = isMobile(), h = Math.max(map.getSize().y, 300);
  const extra = mob ? L.point(0, PEEK + 90) : L.point(0, 0);
  map.setMinZoom(Math.max(4, Math.floor(map.getBoundsZoom(COUNTRY_BOUNDS, false, extra))));
  let b = COUNTRY_BOUNDS.pad(.06);
  if (mob) { // запас знизу під шторку і зверху під плашку, щоб південь можна було витягнути у видиму зону
    const span = b.getNorth() - b.getSouth();
    b = L.latLngBounds([b.getSouth() - span * (PEEK + 40) / h, b.getWest()], [b.getNorth() + span * 80 / h, b.getEast()]);
  }
  map.setMaxBounds(b);
}
lockView(); map.on('resize', lockView);
map.fitBounds(COUNTRY_BOUNDS, { ...pad(10), animate: false });

/* ---------- state ---------- */
let filter = 'all', query = '', me = null, meMarker = null, activeIdx = null, editOn = false;
// Стартовий переліт до міста скасовується будь-якою дією користувача, інакше він перебиває його переліт
let introTimer = null;
let introDone = false; // стартовий переліт закінчився (для тестів: __beermap.introDone)
let userMoved = false; // людина вже сама крутить карту: стартові підлаштування більше не чіпають вид
const cancelIntro = () => { userMoved = true; if (introTimer) { clearTimeout(introTimer); introTimer = null; } };
['pointerdown', 'wheel', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, cancelIntro, { capture: true, passive: true }));
const statusEl = document.getElementById('status');
const toastEl = document.getElementById('toast'); let toastT;
// action: { text, href } – кнопка в підказці (напр. «Замовити з доставкою»)
function say(msg, ms = 6000, action) {
  const link = action ? ` <a class="act" href="${esc(action.href)}" target="_blank" rel="noopener">${esc(action.text)}</a>` : '';
  statusEl.innerHTML = esc(msg) + link; if (!isMobile()) return;
  clearTimeout(toastT); if (!msg) { toastEl.classList.remove('show'); return; }
  toastEl.innerHTML = esc(msg) + link; toastEl.classList.toggle('has-act', !!action); toastEl.classList.add('show');
  toastT = setTimeout(() => toastEl.classList.remove('show'), action ? ms + 4000 : ms);
}

/* ---------- години роботи (з карток Google, за київським часом) ---------- */
const WEEK = 10080, DAYS = ['неділю', 'понеділок', 'вівторок', 'середу', 'четвер', 'пʼятницю', 'суботу'];
// window.__beermapNow: «зараз» для автотестів (заморожений годинник браузера зупиняє анімації Leaflet)
function kyivMinute(d = new Date(window.__beermapNow || Date.now())) { // хвилина тижня від неділі 00:00, як у Google
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday) * 1440 + (+parts.hour % 24) * 60 + (+parts.minute);
}
const hhmm = m => { m = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
/** { open, text, short } або null, якщо годин немає */
function openState(p, w = kyivMinute()) {
  if (p.st === 'temp') return { open: false, text: 'Тимчасово зачинено', short: 'тимчасово зачинено' };
  if (!p.h || !p.h.length) return null;
  for (const [s, e] of p.h) for (const x of [w, w + WEEK]) if (s <= x && x < e) {
    if (e - s >= WEEK) return { open: true, text: 'Відкрито цілодобово', short: 'цілодобово' };
    return { open: true, text: `Відкрито до ${hhmm(e)}`, short: `відкрито до ${hhmm(e)}` };
  }
  let best = null;
  for (const [s] of p.h) { const d = ((s - w) % WEEK + WEEK) % WEEK; if (!best || d < best.d) best = { d, s }; }
  const today = Math.floor(w / 1440), day = Math.floor(((w + best.d) % WEEK) / 1440);
  const when = day === today && best.d < 1440 ? 'сьогодні' : day === (today + 1) % 7 ? 'завтра' : `у ${DAYS[day]}`;
  return { open: false, text: `Зачинено · відкриється ${when} о ${hhmm(best.s)}`, short: `зачинено до ${when === 'сьогодні' ? '' : when + ' '}${hhmm(best.s)}` };
}
const hoursHtml = (p, tag = 'p') => { const o = openState(p); return o ? `<${tag} class="hours ${o.open ? 'on' : 'off'}">${esc(o.text)}</${tag}>` : ''; };
let openNow = false;

/* ---------- render ---------- */
const shortStreet = s => (s || '').replace(/^вулиця\s+/i, '');
const markers = [];
function routeUrl(p) {
  // Маршрут веде на картку закладу в Google:
  // 1) gmaps_url з таблиці; 2) place_id: маршрут точно до картки;
  // 3) картки немає: одразу маршрут, не пошук. Пошук «назва + адреса»
  //    показував рекламу конкурентів і список, а маршрут лише другим дотиком (Дім Пива, грудень 2026).
  const addrText = `${p.street}, ${p.house}, ${p.city}`;
  const searchOnly = /\/maps\/search\//.test(p.gmaps || '') && !/query_place_id=/.test(p.gmaps);
  if (p.gmaps && !searchOnly) return p.gmaps;
  if (p.placeId) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.name + ', ' + addrText)}&destination_place_id=${encodeURIComponent(p.placeId)}`;
  // картки немає: маршрут на текст адреси (без назви – не пошук закладу, без реклами). За координатами Google
  // «прилипав» до чужої картки в тому ж будинку. Номер будинку не схожий на номер («ріг …») – координати.
  if (/^\d/.test(p.house || '')) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addrText)}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${p.c[0]},${p.c[1]}`;
}
// +380957806355 → 095 780 63 55 (так номер і диктують); інші країни як є
const telText = t => t.replace(/^\+38(0\d\d)(\d{3})(\d\d)(\d\d)$/, '$1 $2 $3 $4');
function popupHtml(p) {
  const addr = `${p.street.replace(/^вулиця /i, 'вул. ')}, ${p.house}`;
  return `<div class="pop">
    <h3>${esc(p.name)}</h3><div class="type">${esc(TYPE_LABEL[p.type])}</div>
    <p class="addr">${esc(addr)}${p.old ? `<span class="old">колишня ${esc(shortStreet(p.old))}</span>` : ''}</p>
    ${hoursHtml(p)}
    ${p.note ? `<p class="note">${esc(p.note)}</p>` : ''}
    <div class="acts">
      <a class="go" data-id="${esc(p.id)}" href="${esc(routeUrl(p))}" target="_blank" rel="noopener">Прокласти маршрут</a>
      ${p.tel ? `<a class="call" data-id="${esc(p.id)}" href="tel:${esc(p.tel)}">${esc(cfg.phoneLabel)}<small>${esc(telText(p.tel))}</small></a>` : ''}
      ${tapsBtn(p)}${p === barPlace ? `<button class="sip" data-mybar="1">${isBar(p) ? 'Оновити крани' : 'Оновити список'}</button>` : sipBtn(p)}
      ${p.ig ? `<a class="ig" href="https://instagram.com/${encodeURIComponent(p.ig)}" target="_blank" rel="noopener">Instagram</a>` : ''}
      <button class="share" data-share="${esc(p.id)}" aria-label="Поділитися посиланням на ${esc(p.name)}">Поділитися</button>
    </div>${editOn ? `<button class="rm" data-tel="${PLACES.indexOf(p)}">${p.tel ? 'Змінити телефон' : 'Додати телефон'}</button> <button class="rm" data-hrs="${PLACES.indexOf(p)}">${p.h && p.h.length ? 'Змінити години' : 'Додати години'}</button> ${cfg.about && cfg.about.taps ? `<button class="rm" data-tapsedit="${PLACES.indexOf(p)}">Відмітити напої</button> ${okBtn(p)} <button class="rm okb" data-barlink="${PLACES.indexOf(p)}">Посилання для ${isBar(p) ? 'бару' : 'магазину'}</button> ` : ''}<button class="rm" data-rm="${PLACES.indexOf(p)}">Прибрати з карти</button>` : ''}</div>`;
}
PLACES.forEach((p, i) => {
  const m = L.marker(p.c, { icon: p.icon ? ownIcon(p.icon) : icon(p.type), title: p.name, keyboard: true }).bindPopup(() => popupHtml(p), { maxWidth: 280 });
  m.on('click', () => { setActive(i, false); if (cfg.trailImg && me) walk(p.c); });
  markers[i] = m;
});
let onlyDrink = null; // «Де знайти?» з вітрини: лише місця з цим напоєм
const removed = new Set(); // прибрані власником (до наступної збірки)
/* Пошук «як пишуть люди»: українською й російською, латиницею, з «вул./ул.», номером будинку й типом закладу.
   Усе зводимо до латиниці (г/ґ/х → h, и/і/ї/й/ы → i, е/є/э → e), а для слів від 4 літер ще й до кістяка
   приголосних: «головковская» і «Головківська» → hlvkvsk. */
const TR = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'h', д: 'd', е: 'e', є: 'e', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ь: '', ю: 'iu', я: 'ia', ы: 'i', э: 'e', ъ: '', ё: 'e' };
const fold = s => [...String(s || '').toLowerCase().replace(/[’'`ʼ]/g, '')].map(ch => TR[ch] ?? ch).join('')
  .replace(/kh/g, 'h').replace(/g/g, 'h').replace(/[yj]/g, 'i').replace(/w/g, 'v');
const skel = w => w.replace(/[aeiou]/g, '');
// типи вулиць у запиті нічого не значать: «вул. Болгарська» = «Болгарська»
const STREET_WORDS = new Set(['vul', 'vulitsia', 'ul', 'ulitsa', 'prosp', 'prospekt', 'pr', 'prov', 'provulok', 'per', 'pereulok', 'bul', 'bulvar', 'bulv', 'pl', 'plosha', 'ploshad', 'uzviz', 'spusk']);
const qWords = q => fold(q).replace(/(\d+)\s*-?\s*([a-z]{1,2})\b/g, '$1$2').split(/[^a-z0-9]+/).filter(w => w && !STREET_WORDS.has(w));
const hayOf = new Map();
function hay(p) {
  if (!hayOf.has(p)) {
    const words = fold(`${p.name} ${p.city} ${p.street} ${p.old || ''} ${String(p.house).replace(/[\s-]/g, '')} ${TYPE_LABEL[p.type]} ${p.type === 'bar' ? cfg.filterBar || '' : cfg.filterShop || ''}`)
      .split(/[^a-z0-9]+/).filter(Boolean);
    hayOf.set(p, { text: words.join(' '), words, skels: words.filter(w => w.length >= 4).map(skel) });
  }
  return hayOf.get(p);
}
function wordMatches(h, w) {
  if (h.text.includes(w)) return true;
  if (/^\d/.test(w)) return h.words.includes(w); // номер будинку: точно
  return w.length >= 4 && skel(w).length >= 3 && h.skels.some(s => s.startsWith(skel(w)));
}
function matches(p) {
  if (removed.has(p)) return false;
  if (filter !== 'all' && p.type !== filter) return false;
  if (openNow) { const o = openState(p); if (!o || !o.open) return false; }
  if (onlyDrink && !freshTaps(t => t.drink === onlyDrink && t.place === p.id).length) return false;
  if (!query) return true;
  const h = hay(p);
  return qWords(query).every(w => wordMatches(h, w));
}
function applyFilterToMarkers() {
  cluster.clearLayers();
  cluster.addLayers(PLACES.map((p, i) => matches(p) ? markers[i] : null).filter(Boolean));
}
const km = (a, b) => {
  const R = 6371, t = x => x * Math.PI / 180; const dLa = t(b[0] - a[0]), dLo = t(b[1] - a[1]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(a[0])) * Math.cos(t(b[0])) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h));
};
const fmtKm = d => d < 1 ? `${Math.round(d * 1000 / 10) * 10} м` : d < 20 ? `${d.toFixed(1).replace('.', ',')} км` : `${Math.round(d)} км`;

// розгорнуті міста: з cityOrder, а якщо порядок не задано, то головне місто (де найбільше точок)
const openCities = new Set(URL_CITY ? [URL_CITY] : CITY_ORDER.length ? CITY_ORDER : [cfg.focusCity].filter(Boolean));
function placeLi(p, i, dist) {
  // у режимі «найближчі» список змішує міста, тому показуємо й місто
  const addr = `${dist != null ? `${p.city}, ` : ''}${shortStreet(p.street)}, ${p.house}${p.old ? ` (кол. ${shortStreet(p.old)})` : ''}`;
  return `<li class="place${i === activeIdx ? ' active' : ''}" data-i="${i}" tabindex="0" role="button">
    <span class="dot">${markerSvg(p.type, 26, p.icon)}</span>
    <span><b>${esc(p.name)}</b><small>${esc(addr)}</small>${(o => o ? `<small class="hours ${o.open ? 'on' : 'off'}">${esc(o.short)}</small>` : '')(openState(p))}</span>
    ${dist != null ? `<span class="km">${fmtKm(dist)}</span>` : ''}</li>`;
}
const chev = '<svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="m5 9 7 7 7-7"/></svg>';
function renderList() {
  const el = document.getElementById('list');
  const vis = PLACES.map((p, i) => ({ p, i })).filter(x => matches(x.p));
  if (!vis.length) { el.innerHTML = '<div class="empty">Нічого не знайшли. Спробуйте іншу вулицю або місто.</div>'; return; }
  if (me) {
    const withD = vis.map(x => ({ ...x, d: km(me, x.p.c) })).sort((a, b) => a.d - b.d);
    el.innerHTML = `<div class="nearhead"><h2>Найближчі до вас</h2><button id="byCity">Показати по містах</button></div>
      <ul style="list-style:none;margin:0;padding:0 12px">${withD.map(x => placeLi(x.p, x.i, x.d)).join('')}</ul>`;
    document.getElementById('byCity').onclick = () => { me = null; renderList(); };
    return;
  }
  const groups = {}; vis.forEach(x => (groups[x.p.city] ??= []).push(x));
  const rank = c => { if (c === URL_CITY) return -1; const i = CITY_ORDER.indexOf(c); return i < 0 ? 99 : i; };
  const cityNames = Object.keys(groups).sort((a, b) => rank(a) - rank(b) || groups[b].length - groups[a].length || a.localeCompare(b, 'uk'));
  el.innerHTML = cityNames.map(c => {
    const open = query ? true : openCities.has(c);
    return `<section class="city" data-open="${open}" data-city="${esc(c)}">
      <button aria-expanded="${open}"><h2>${esc(c)}</h2><span><span class="count">${groups[c].length}</span> ${chev}</span></button>
      <ul>${groups[c].map(x => placeLi(x.p, x.i)).join('')}</ul></section>`;
  }).join('');
}
document.getElementById('list').addEventListener('click', e => {
  const cityBtn = e.target.closest('.city>button');
  if (cityBtn) {
    const s = cityBtn.parentElement, c = s.dataset.city; openCities.has(c) ? openCities.delete(c) : openCities.add(c);
    const open = openCities.has(c); s.dataset.open = open; cityBtn.setAttribute('aria-expanded', open);
    if (open) { const pts = PLACES.filter(p => p.city === c).map(p => p.c); if (pts.length) map.flyToBounds(pts, { ...pad(60), maxZoom: 14, duration: .6 }); }
    return;
  }
  const li = e.target.closest('.place'); if (li) setActive(+li.dataset.i, true);
});
document.getElementById('list').addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('place')) { e.preventDefault(); setActive(+e.target.dataset.i, true); }
});

const panel = document.getElementById('panel');
function setActive(i, fly) {
  activeIdx = i;
  document.querySelectorAll('.place').forEach(n => n.classList.toggle('active', +n.dataset.i === i));
  const p = PLACES[i], m = markers[i];
  if (fly && m) {
    if (isMobile()) panel.dataset.open = 'false';
    // Зум 16 більший за disableClusteringAtZoom (15): після перельоту маркер точно окремий.
    const z = Math.max(map.getZoom(), 16);
    // на телефоні зсуваємо центр, щоб точка й попап були над шторкою
    const c = isMobile() ? map.unproject(map.project(p.c, z).subtract([0, 90 - PEEK / 2]), z) : p.c;
    const token = ++flyToken;
    map.once('moveend', () => openWhenShown(m, token, Date.now()));
    map.flyTo(c, z, { duration: .6 });
  }
}
// Кластер додає маркер на карту трохи після moveend (власна анімація). Чекаємо, поки з'явиться іконка.
let flyToken = 0;
function openWhenShown(m, token, t0) {
  if (token !== flyToken) return; // користувач уже вибрав інше
  if (m._icon) { m.openPopup(); return; }
  if (Date.now() - t0 > 3000) { cluster.zoomToShowLayer(m, () => m.openPopup()); return; }
  requestAnimationFrame(() => openWhenShown(m, token, t0));
}

/* ---------- controls ---------- */
document.querySelectorAll('.chip[data-f]').forEach(b => b.onclick = () => {
  filter = b.dataset.f; document.querySelectorAll('.chip[data-f]').forEach(x => x.setAttribute('aria-pressed', x === b));
  applyFilterToMarkers(); renderList();
});
// усі точки одного типу (напр. лише фірмові крамниці): фільтр «Магазини / Бари» нічого не дає, ховаємо
if (new Set(PLACES.map(p => p.type)).size < 2) document.querySelectorAll('.chip[data-f]').forEach(b => { b.hidden = true; });
// «Відкрито зараз»: лише якщо хоч у якоїсь точки є години з Google
const openBtn = document.getElementById('openNow');
if (PLACES.some(p => p.h && p.h.length)) {
  openBtn.hidden = false;
  openBtn.onclick = () => {
    openNow = !openNow; openBtn.setAttribute('aria-pressed', openNow);
    applyFilterToMarkers(); renderList();
    if (openNow) { const n = PLACES.filter(matches).length; say(n ? `Відкрито зараз: ${n}.` : 'Зараз усі зачинені (або години невідомі).', 5000); }
  };
}
let qt; document.getElementById('q').addEventListener('input', e => {
  clearTimeout(qt); qt = setTimeout(() => {
    query = e.target.value.trim().toLowerCase(); applyFilterToMarkers(); renderList();
    const pts = PLACES.filter(matches).map(p => p.c);
    if (query && pts.length) map.flyToBounds(pts, { ...pad(60), maxZoom: 15, duration: .5 });
  }, 180);
});

// Геолокація тільки з пристрою, без ручного встановлення точки
const nearBtn = document.getElementById('near'), fab = document.getElementById('fab');
// Два запити одразу: швидкий (Wi-Fi/вишки або свіжа точка до 5 хв, зазвичай < 1 с) і точний (GPS, буває 15–30 с).
// Показуємо першу відповідь, точну – тихо доуточнюємо (камера не стрибає, якщо найближчий заклад той самий).
let geoRun = 0;
function locateMe(quiet) { // quiet: шукаємо для «Де знайти». Не вийшло – просто лишаємо всі місця на карті
  quiet = quiet === true; if (!quiet) count('near');
  if (!navigator.geolocation) { if (!quiet) say('Браузер не вміє визначати місцезнаходження.'); return; }
  const run = ++geoRun; let got = null, fails = 0, denied = false;
  const busy = on => [nearBtn, fab].forEach(b => on ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'));
  busy(true); if (!quiet) say('Шукаємо вас…', 15000);
  const ok = (pos, precise) => {
    if (run !== geoRun) return;
    const ll = [pos.coords.latitude, pos.coords.longitude], acc = pos.coords.accuracy || 0;
    if (!got) { got = { ll, acc }; busy(false); setMe(ll, acc); return; }
    if (!precise || acc >= got.acc || km(got.ll, ll) < 0.05) return;
    const nearest = x => PLACES.filter(matches).reduce((b, p) => (!b || km(x, p.c) < km(x, b.c) ? p : b), null);
    const same = nearest(got.ll) === nearest(ll);
    got = { ll, acc };
    if (same && meMarker) { me = ll; meMarker.setLatLng(ll); renderList(); if (trailTo) walk(trailTo, false); } else setMe(ll, acc);
  };
  const fail = err => {
    if (run !== geoRun) return;
    if (err && err.code === 1) denied = true;
    if (++fails < 2 || got) return;
    busy(false); if (quiet) return;
    say((denied ? 'Доступ до геолокації заборонено.' : 'Не вдалося визначити місцезнаходження.') + ' Перевірте дозвіл на геолокацію в браузері.', 7000);
  };
  navigator.geolocation.getCurrentPosition(p => ok(p, false), fail, { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 });
  navigator.geolocation.getCurrentPosition(p => ok(p, true), fail, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
}
nearBtn.onclick = locateMe; fab.onclick = locateMe;
const NEAR_KM = 30; // ближче за це в кадр беремо ще й сусідні заклади; далі тільки людину і найближчий
// Слідом до найближчого (images.trail, картинка «носком» угору): від людини до закладу по черзі з'являються сліди.
// Рахуємо в пікселях екрана, тож після зуму перебудовуємо без анімації.
let trail = [], trailTo = null;
function clearTrail() { trail.forEach(m => map.removeLayer(m)); trail = []; trailTo = null; }
function walk(to, animate = true) {
  if (!cfg.trailImg || !me) return;
  clearTrail(); trailTo = to;
  const a = map.latLngToLayerPoint(me), b = map.latLngToLayerPoint(to), D = a.distanceTo(b), from = 32, len = D - from - 34;
  if (len < 0) return; // стоїть біля дверей
  const n = Math.min(26, Math.floor(len / 24) + 1), nx = -(b.y - a.y) / D, ny = (b.x - a.x) / D, bend = Math.min(56, D * .16); // дуга, а не лінійка
  for (let i = 0; i < n; i++) {
    const t = (from + (n > 1 ? len * i / (n - 1) : len / 2)) / D, h = 4 * bend * t * (1 - t), dh = 4 * bend * (1 - 2 * t), side = i % 2 ? 7 : -7;
    const dx = b.x - a.x + nx * dh, dy = b.y - a.y + ny * dh, l = Math.hypot(dx, dy);
    const pt = L.point(a.x + (b.x - a.x) * t + nx * h - dy / l * side, a.y + (b.y - a.y) * t + ny * h + dx / l * side);
    trail.push(L.marker(map.layerPointToLatLng(pt), { interactive: false, keyboard: false, zIndexOffset: -5000,
      icon: L.divIcon({ className: `step${animate ? '' : ' still'}`, iconSize: [18, 28], iconAnchor: [9, 14],
        html: `<img src="${esc(cfg.trailImg)}" alt="" style="--a:${Math.round(Math.atan2(dy, dx) * 180 / Math.PI + 90)}deg;animation-delay:${i * 130}ms">` }) }).addTo(map));
  }
}
map.on('zoomend', () => { if (trailTo) walk(trailTo, false); });
function setMe(ll, acc = 0) {
  clearTrail();
  me = ll;
  if (meMarker) map.removeLayer(meMarker);
  // «Ви тут»: своя картинка клієнта (images.me, напр. бджілка) або кругла іконка «Що поруч»
  const meIcon = cfg.meIcon
    ? L.divIcon({ className: '', html: `<img class="me-pic" src="${esc(cfg.meIcon)}" alt="Ви тут">`, iconSize: [44, 48], iconAnchor: [22, 24] })
    : L.divIcon({ className: '', html: `<div class="me"><img src="${esc(cfg.nearIcon)}" alt="Ви тут"></div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
  meMarker = L.marker(me, { zIndexOffset: 1000, icon: meIcon })
    .addTo(map).bindTooltip('Ви тут', { direction: 'top', offset: [0, -14] });
  const sorted = PLACES.filter(matches).map(p => ({ p, d: km(me, p.c) })).sort((a, b) => a.d - b.d);
  const n = sorted[0];
  // У кадрі: користувач і найближчий заклад, плюс сусідні, тільки якщо вони майже так само близько.
  // Інакше (раніше) у кадр потрапляли заклади з інших міст і камера відлітала на всю Україну.
  // Далекий найближчий (інше місто): у кадрі людина і цей заклад, щоб було видно, куди їхати.
  if (n) {
    const lim = n.d <= NEAR_KM ? Math.max(n.d * 1.5, n.d + 1) : n.d;
    const pts = sorted.filter(x => x.d <= lim).slice(0, 3).map(x => x.p.c);
    map.flyToBounds([me, ...pts], { ...pad(70), maxZoom: 16, duration: .8 });
    if (cfg.trailImg) map.once('moveend', () => { if (me === ll) walk(n.p.c); });
  } else {
    map.flyTo(me, Math.max(map.getZoom(), 13), { duration: .8 });
  }
  renderList();
  const accText = acc > 800 ? ` Місце визначено приблизно (±${fmtKm(acc / 1000)}).` : '';
  const FAR_KM = 50; // далі: у місті людини точок немає, кажемо це прямо
  // далеко й є доставка: одразу пропонуємо замовити (cfg.order: магазин або застосунок клієнта)
  const drink = onlyDrink && drinks && drinks.find(d => d.id === onlyDrink), more = sorted.length - 1;
  if (n && drink) say(`«${drink.title}» ${n.d > FAR_KM ? 'у вашому місті поки не відмічали. Найближче' : 'найближче'}: ${n.p.name}${n.d > FAR_KM ? `, ${n.p.city}` : ''}, ${fmtKm(n.d)}.${more ? ` Ще ${more} ${plural(more, 'місце', 'місця', 'місць')} у списку.` : ''}${accText}`, 9000);
  else if (n && n.d > FAR_KM) say(`У вашому місті поки немає. Найближче: ${n.p.name}, ${n.p.city}, ${fmtKm(n.d)}.${accText}`, 9000, cfg.order && { text: cfg.order.label, href: cfg.order.url });
  else if (n) say(`Найближче: ${n.p.name}, ${fmtKm(n.d)}.${isMobile() ? ' Потягніть список угору, щоб побачити всі.' : ''}${accText}`, 7000);
  else say(`Поруч нічого не знайшли.${accText}`, 7000);
}

const handle = document.getElementById('handle');
handle.onclick = () => { panel.dataset.open = panel.dataset.open === 'true' ? 'false' : 'true'; };
// свайп шторки вгору/вниз
let ty = null;
panel.addEventListener('touchstart', e => {
  if (e.target.closest('.list') && panel.dataset.open === 'true' && document.getElementById('list').scrollTop > 0) { ty = null; return; }
  ty = e.touches[0].clientY;
}, { passive: true });
panel.addEventListener('touchend', e => {
  if (ty == null) return; const dy = e.changedTouches[0].clientY - ty; ty = null;
  if (dy < -40) panel.dataset.open = 'true'; else if (dy > 40) panel.dataset.open = 'false';
}, { passive: true });
document.getElementById('q').addEventListener('focus', () => { if (isMobile()) panel.dataset.open = 'true'; });
map.on('click', () => { if (isMobile() && panel.dataset.open === 'true') panel.dataset.open = 'false'; });

/* ---------- boot: точки вже з координатами, ставимо одразу ---------- */
renderList();
applyFilterToMarkers();
// без анімації: інакше її кінець обриває переліт до міста нижче (на телефоні карта лишалась на зумі 6)
if (PLACES.length) map.fitBounds(L.latLngBounds(PLACES.map(p => p.c)), { ...pad(40), animate: false });
// одразу показуємо місто, де найбільше точок (або focusCity з конфігу)
const focus = PLACES.filter(p => p.city === FOCUS_CITY).map(p => p.c);
if (!focus.length) introDone = true;
if (focus.length) introTimer = setTimeout(() => { introTimer = null;
  // після перельоту й перебудови груп перевіряємо, чи не сховалась мітка (під навантаженням переліт довший – чекаємо, а не таймер)
  let done = false;
  const after = () => { if (done) return; if (map._animatingZoom) { setTimeout(after, 150); return; } done = true; unhide(focus, 3); };
  map.flyToBounds(focus, { ...pad(50), duration: 1.2 });
  map.once('zoomend', () => cluster.once('animationend', after));
  map.once('moveend', () => setTimeout(after, 450)); }, 600);
// телефон: точки поруч з містом (інше місто, група) не мають ховатися під шторкою чи плашкою –
// якщо після перельоту якась мітка під ними, один-два рази розширюємо рамку, щоб вона влізла
function unhide(bounds, tries, confirm = 1) {
  if (!isMobile() || !tries || userMoved) { introDone = true; return; }
  // рахуємо за координатами видимих міток/груп (а не за DOM-картинками: ті ще можуть бути посеред анімації)
  const top = document.querySelector('.mhead')?.getBoundingClientRect().bottom || 0, bottom = panel.getBoundingClientRect().top;
  const box = map.getContainer().getBoundingClientRect(), R = 24, seen = new Set(), extra = [];
  for (const m of markers) {
    const v = cluster.getVisibleParent(m); if (!v || seen.has(v)) continue; seen.add(v);
    const pt = map.latLngToContainerPoint(v.getLatLng()), x = pt.x + box.left, y = pt.y + box.top;
    if (x + R <= 0 || x - R >= innerWidth || y - R >= innerHeight || y + R <= 0) continue; // не на екрані
    if (y + R > bottom || y - R < top) extra.push(v.getLatLng());
  }
  if (!extra.length) {
    // групи могли ще не перебудуватись: перевіряємо ще раз трохи згодом, тоді вже «готово»
    if (confirm > 0) { setTimeout(() => unhide(bounds, tries, confirm - 1), 350); return; }
    introDone = true; return;
  }
  const next = L.latLngBounds(bounds).extend(L.latLngBounds(extra));
  map.fitBounds(next, { ...pad(50), animate: false });
  setTimeout(() => unhide(next, tries - 1, 1), 120);
}

/* ---------- «Додати точку»: тільки за особистим посиланням власника ?edit=ключ ---------- */
// Ключ запам'ятовуємо в браузері й одразу прибираємо з адреси: переслана з відкритої карти ссилка його не віддасть
const EDIT_STORE = `beermap-edit:${cfg.id}`;
const EDIT_KEY = (() => {
  const u = new URL(location.href), k = u.searchParams.get('edit');
  if (k) {
    try { localStorage.setItem(EDIT_STORE, k); } catch (e) { /* приватний режим: ключ тільки на цю сесію */ }
    u.searchParams.delete('edit'); history.replaceState(null, '', u.pathname + u.search + u.hash);
    return k;
  }
  try { return localStorage.getItem(EDIT_STORE); } catch (e) { return null; }
})();
const dlg = document.getElementById('edDlg'), stepEl = document.getElementById('edStep');
let editInstant = true, pendingMarker = null, asking = null; // asking: місце з Untappd, яке зараз додаємо
async function api(action, body = {}) {
  try {
    const r = await fetch(`${cfg.editApi}/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: cfg.id, key: EDIT_KEY, ...body }) });
    return { status: r.status, ...await r.json().catch(() => ({ ok: false, error: `Помилка сервера (${r.status}).` })) };
  } catch (e) { return { ok: false, error: 'Немає зв’язку. Перевірте інтернет і спробуйте ще раз.' }; }
}
// Посилання для бару (?bar=ключ): бармен відмічає крани тільки своєї точки (worker/bars.mjs)
const BAR_STORE = `beermap-bar:${cfg.id}`;
let BAR_KEY = (() => {
  const u = new URL(location.href), k = u.searchParams.get('bar');
  if (k) { try { localStorage.setItem(BAR_STORE, k); } catch (e) { /* приватний режим: тільки на цей раз */ } return k; } // ключ лишаємо в адресі: бармен зберігає сторінку в закладки
  try { return localStorage.getItem(BAR_STORE); } catch (e) { return null; }
})();
let barPlace = null;
const whenText = () => editInstant ? 'за 2–3 хвилини' : 'після нічного оновлення';
function showStep(html, onMount) { stepEl.innerHTML = html; onMount && onMount(); }
function dropPending() { if (pendingMarker) { map.removeLayer(pendingMarker); pendingMarker = null; } }
function stepUrl(msg = '', val = '') {
  showStep(`<p class="hint">Відкрийте заклад у Google Maps → «Поділитися» → «Копіювати посилання» і вставте сюди.</p>
    <input id="edUrl" type="url" inputmode="url" autocomplete="off" placeholder="https://maps.app.goo.gl/…" value="${esc(val)}">
    ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
    <div class="acts">${navigator.clipboard && navigator.clipboard.readText ? '<button type="button" id="edPaste">Вставити</button>' : ''}
      <button type="button" data-close>Скасувати</button><button type="button" class="primary" id="edFind">Знайти</button></div>
    <p class="more"><button type="button" class="link" id="edAddr">Немає в Google? Додати за адресою</button><br>
      <button type="button" class="link" id="edBulk">Багато точок? Додати списком</button></p>`, () => {
    document.getElementById('edBulk').onclick = () => stepBulk();
    document.getElementById('edAddr').onclick = () => stepAddr();
    const inp = document.getElementById('edUrl'), find = () => inp.value.trim() && resolve(inp.value.trim());
    document.getElementById('edFind').onclick = find;
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
    inp.addEventListener('paste', () => setTimeout(find, 0));
    const paste = document.getElementById('edPaste');
    if (paste) paste.onclick = async () => { try { inp.value = (await navigator.clipboard.readText()).trim(); find(); } catch (e) { inp.focus(); } };
    if (!isMobile()) inp.focus();
  });
}
async function resolve(url) {
  showStep('<p class="hint">Шукаємо заклад у Google…</p>');
  const r = await api('resolve', { url });
  if (!r.ok) return stepUrl(r.error, url);
  choose(r, url);
}
function choose(r, url, title = 'За посиланням кілька схожих місць. Яке ваше?') {
  if (r.candidates) {
    showStep(`<p>${esc(title)}</p>${r.candidates.map((c, i) => `<button type="button" class="cand" data-c="${i}">${esc(c.name)}<small>${esc(c.address)}</small></button>`).join('')}
      <div class="acts"><button type="button" id="edBack">Інше посилання</button></div>`, () => {
      stepEl.querySelectorAll('[data-c]').forEach(b => b.onclick = () => preview(r.candidates[+b.dataset.c], url));
      document.getElementById('edBack').onclick = () => stepUrl('', url);
    });
    return;
  }
  preview(r.place, url);
}
// Точки без картки Google: назва + адреса → координати будинку (Google), маршрут потім веде просто до точки
function stepAddr(msg = '', name = cfg.name || '', line = '') {
  showStep(`<p class="hint">Для магазину, якого ще немає в Google Maps. Вкажіть назву і адресу: місто, вулицю, номер будинку.</p>
    <input id="edName" type="text" autocomplete="off" placeholder="Назва" value="${esc(name)}">
    <input id="edLine" type="text" autocomplete="off" placeholder="Харків, вулиця Сумська, 10" value="${esc(line)}">
    ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
    <div class="acts"><button type="button" id="edBack">Назад</button><button type="button" class="primary" id="edFindAddr">Знайти</button></div>`, () => {
    const nm = document.getElementById('edName'), ln = document.getElementById('edLine');
    const find = async () => {
      if (!nm.value.trim() || !ln.value.trim()) return;
      const n = nm.value.trim(), l = ln.value.trim();
      showStep('<p class="hint">Шукаємо адресу…</p>');
      const r = await api('address', { name: n, line: l });
      if (!r.ok) return stepAddr(r.error, n, l);
      preview({ ...r.place, name: n }, null, () => stepAddr('', n, l));
    };
    document.getElementById('edFindAddr').onclick = find;
    document.getElementById('edBack').onclick = () => stepUrl();
    ln.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
    if (!isMobile()) (name ? ln : nm).focus();
  });
}
function preview(pl, url, back) {
  const byAddr = !!back; back = back || (() => stepUrl('', url));
  dropPending();
  pendingMarker = L.marker([pl.lat, pl.lng], { icon: L.divIcon({ html: markerSvg(pl.type), className: 'pending', iconSize: [38, 38], iconAnchor: [19, 19] }), zIndexOffset: 900 }).addTo(map);
  map.flyTo(isMobile() ? map.unproject(map.project([pl.lat, pl.lng], 16).add([0, 120]), 16) : [pl.lat, pl.lng], 16, { duration: .6 });
  let type = pl.type;
  const exists = pl.existing === 'active';
  showStep(`<div class="card"><b>${esc(pl.name)}</b><small>${esc(pl.address)}</small></div>
    ${exists ? '<p class="warn">Цей заклад уже є на карті.</p>' : ''}
    ${pl.closed ? '<p class="warn">Google позначає цей заклад як закритий назавжди. Перевірте, чи він працює.</p>' : ''}
    ${exists ? '' : `<div class="row" role="group" aria-label="Тип">${['shop', 'bar'].map(t => `<button type="button" class="chip" data-t="${t}" aria-pressed="${t === type}">${esc(TYPE_LABEL[t])}</button>`).join(' ')}</div>`}
    <div class="acts"><button type="button" id="edBack">${byAddr ? 'Інша адреса' : 'Інше посилання'}</button>
      ${exists ? '<button type="button" class="primary" data-close>Добре</button>' : `<button type="button" class="primary" id="edAdd">${pl.existing === 'inactive' ? 'Повернути на карту' : 'Додати на карту'}</button>`}</div>`, () => {
    document.getElementById('edBack').onclick = () => { dropPending(); back(); };
    stepEl.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
      type = b.dataset.t; stepEl.querySelectorAll('[data-t]').forEach(x => x.setAttribute('aria-pressed', x === b));
      pendingMarker.setIcon(L.divIcon({ html: markerSvg(type), className: 'pending', iconSize: [38, 38], iconAnchor: [19, 19] }));
    });
    const add = document.getElementById('edAdd');
    if (add) add.onclick = async () => {
      add.disabled = true; add.textContent = 'Додаємо…';
      const r = await api('add', byAddr
        ? { type, address: { name: pl.name, city: pl.city, street: pl.street, house: pl.house, lat: pl.lat, lng: pl.lng } }
        : { placeId: pl.place_id, type });
      if (!r.ok) { add.disabled = false; add.textContent = 'Спробувати ще раз'; stepEl.querySelector('.acts').insertAdjacentHTML('beforebegin', `<p class="err">${esc(r.error)}</p>`); return; }
      editInstant = r.built !== false;
      if (asking) { const v = asking.venue; found = found.filter(x => x.venue !== v); asking = null; api('found-done', { venue: v }); }
      pendingMarker.bindTooltip(`${pl.name}: оновлюється`, { direction: 'top', offset: [0, -16] });
      pendingMarker = null; // лишається на карті до оновлення
      showStep(`<p><b>Готово!</b> «${esc(pl.name)}» з’явиться на карті для всіх ${whenText()}.</p>
        <div class="acts"><button type="button" data-close>Закрити</button><button type="button" class="primary" id="edMore">Додати ще</button></div>`,
      () => { document.getElementById('edMore').onclick = () => stepUrl(); });
    };
  });
}
/* ---------- «Додати списком»: десятки точок з Excel або посилань ---------- */
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
function bulkLines(text) {
  const seen = new Set(), out = [];
  for (let line of String(text).split(/\r?\n/)) {
    line = line.replace(/\t+/g, ', ').replace(/\s+/g, ' ').replace(/^[,;\s]+|[,;\s]+$/g, '');
    if (!line || seen.has(line.toLowerCase())) continue;
    if (!out.length && !seen.size && /^(назва|название|name|заклад|магазин|точка)(?!\p{L})/iu.test(line) && !/\d/.test(line)) { seen.add('#'); continue; }
    seen.add(line.toLowerCase()); out.push(line);
  }
  return out.slice(0, 200);
}
function stepBulk(msg = '', val = '') {
  document.getElementById('edTitle').textContent = 'Додати списком';
  showStep(`<p class="hint">Кожна точка з нового рядка: посилання Google Maps або «Назва, місто, адреса». Можна скопіювати стовпці з Excel. До 200 точок.</p>
    <textarea id="edList" rows="8" placeholder="Hoppy Hog, Одеса, Дерибасівська 5&#10;https://maps.app.goo.gl/…">${esc(val)}</textarea>
    ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
    <div class="acts"><button type="button" id="edOne">Одна точка</button><button type="button" class="primary" id="edBulkFind">Знайти</button></div>`, () => {
    document.getElementById('edOne').onclick = () => { document.getElementById('edTitle').textContent = 'Додати точку'; stepUrl(); };
    document.getElementById('edBulkFind').onclick = () => {
      const text = document.getElementById('edList').value, lines = bulkLines(text);
      if (!lines.length) return stepBulk('Список порожній.', text);
      bulkResolve(lines, text);
    };
  });
}
async function bulkResolve(lines, text) {
  const results = [];
  for (const part of chunks(lines, 8)) { // воркер шукає пачками: ліміт безкоштовного Cloudflare
    showStep(`<p class="hint">Шукаємо в Google: ${results.length} з ${lines.length}…</p><div class="progress"><i style="width:${Math.round(results.length / lines.length * 100)}%"></i></div>`);
    const r = await api('bulk-resolve', { lines: part });
    if (!r.ok) return stepBulk(r.error, text);
    results.push(...r.results);
  }
  bulkReview(results, text);
}
function bulkReview(results, text) {
  const ok = results.filter(r => r.place && r.place.existing !== 'active').length;
  const opt = (t, sel) => `<option value="${t}"${t === sel ? ' selected' : ''}>${esc(TYPE_LABEL[t])}</option>`;
  const rowHtml = (r, i) => {
    if (r.error) return `<li class="bad"><span>✕</span><div><b>${esc(r.line)}</b><small>${esc(r.error)}</small></div></li>`;
    if (r.place && r.place.existing === 'active') return `<li class="dup"><span>↺</span><div><b>${esc(r.place.name)}</b><small>Уже на карті · ${esc(r.place.address)}</small></div></li>`;
    if (r.place) return `<li><input type="checkbox" data-i="${i}" checked aria-label="Додати ${esc(r.place.name)}"><div><b>${esc(r.place.name)}</b><small>${r.place.existing === 'inactive' ? 'Повернемо на карту · ' : ''}${esc(r.place.address)}</small>
      ${r.place.closed ? '<small class="warn">Google: закрито назавжди</small>' : ''}</div><select data-t="${i}" aria-label="Тип">${opt('shop', r.place.type)}${opt('bar', r.place.type)}</select></li>`;
    return `<li class="many"><span>?</span><div><b>${esc(r.line)}</b><select data-c="${i}" aria-label="Оберіть заклад"><option value="">Оберіть, який саме (або пропустити)</option>
      ${r.candidates.map((c, k) => `<option value="${k}">${esc(c.name)}: ${esc(c.address)}</option>`).join('')}</select></div><select data-t="${i}" aria-label="Тип">${opt('shop', r.candidates[0].type)}${opt('bar', r.candidates[0].type)}</select></li>`;
  };
  showStep(`<p>Знайшли ${ok} з ${results.length}. Перевірте список і натисніть «Додати».</p>
    <ol class="bulk">${results.map(rowHtml).join('')}</ol>
    <div class="acts"><button type="button" id="edBack">Змінити список</button><button type="button" class="primary" id="edBulkAdd"></button></div>`, () => {
    const picked = () => results.map((r, i) => {
      const t = stepEl.querySelector(`[data-t="${i}"]`)?.value;
      if (r.place && r.place.existing !== 'active') return stepEl.querySelector(`[data-i="${i}"]`).checked ? { place: r.place, type: t } : null;
      if (r.candidates) { const v = stepEl.querySelector(`[data-c="${i}"]`).value; return v === '' ? null : { place: r.candidates[+v], type: t }; }
      return null;
    }).filter(Boolean);
    const btn = document.getElementById('edBulkAdd');
    const upd = () => { const n = picked().length; btn.textContent = n ? `Додати ${n}` : 'Нічого не вибрано'; btn.disabled = !n; };
    stepEl.addEventListener('change', upd); upd();
    document.getElementById('edBack').onclick = () => stepBulk('', text);
    btn.onclick = async () => {
      const items = picked(), parts = chunks(items, 20), added = [], skipped = [];
      btn.disabled = true;
      for (let k = 0; k < parts.length; k++) {
        btn.textContent = `Додаємо ${added.length + skipped.length} з ${items.length}…`;
        const r = await api('bulk-add', { items: parts[k].map(x => ({ placeId: x.place.place_id, type: x.type })), build: k === parts.length - 1 });
        if (!r.ok) { btn.disabled = false; upd(); stepEl.querySelector('.acts').insertAdjacentHTML('beforebegin', `<p class="err">${esc(r.error)} Додано вже: ${added.length}.</p>`); return; }
        added.push(...r.added); skipped.push(...r.skipped);
        if (k === parts.length - 1) editInstant = r.built !== false;
      }
      for (const x of items) L.marker([x.place.lat, x.place.lng], { icon: L.divIcon({ html: markerSvg(x.type), className: 'pending', iconSize: [38, 38], iconAnchor: [19, 19] }) })
        .addTo(map).bindTooltip(`${x.place.name}: оновлюється`, { direction: 'top', offset: [0, -16] });
      showStep(`<p><b>Готово!</b> Додано ${added.length} ${plural(added.length, 'точку', 'точки', 'точок')}. На карті для всіх з’являться ${whenText()}.</p>
        ${skipped.length ? `<p class="hint">Пропустили, бо вже є на карті: ${skipped.map(esc).join(', ')}.</p>` : ''}
        <div class="acts"><button type="button" class="primary" data-close>Закрити</button></div>`);
    };
  });
}
function openAdd() { if (isMobile()) panel.dataset.open = 'false'; document.getElementById('edTitle').textContent = 'Додати точку'; stepUrl(); dlg.showModal(); }
dlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) dlg.close(); });
dlg.addEventListener('close', () => { if (pendingMarker) dropPending(); if (backToFound) { backToFound = false; asking = null; if (found.length) askFound(); } });
document.addEventListener('click', async e => {
  const b = e.target.closest('button[data-rm]'); if (!b) return;
  const p = PLACES[+b.dataset.rm];
  if (!confirm(`Прибрати «${p.name}» (${p.city}, ${shortStreet(p.street)}, ${p.house}) з карти?`)) return;
  b.disabled = true; b.textContent = 'Прибираємо…';
  const r = await api('remove', { placeId: p.placeId, name: p.name, street: p.street, house: p.house });
  if (!r.ok) { b.disabled = false; b.textContent = 'Прибрати з карти'; say(r.error, 7000); return; }
  editInstant = r.built !== false;
  map.closePopup(); removed.add(p); applyFilterToMarkers(); renderList();
  say(`«${p.name}» прибрано. Для всіх зникне ${whenText()}.`, 7000);
});
// телефон магазину: кнопка дзвінка в картці (колонка phone у таблиці)
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-tel]'); if (!b) return;
  const i = +b.dataset.tel, p = PLACES[i];
  if (isMobile()) panel.dataset.open = 'false';
  document.getElementById('edTitle').textContent = 'Телефон магазину';
  showStep(`<p class="hint">${esc(p.name)}: ${esc(p.city)}, ${esc(shortStreet(p.street))}, ${esc(p.house)}. У картці з’явиться кнопка «${esc(cfg.phoneLabel)}». Порожньо: без кнопки.</p>
    <input id="edTel" type="tel" inputmode="tel" autocomplete="off" placeholder="095 123 45 67" value="${esc(p.tel ? telText(p.tel) : '')}">
    <div class="acts"><button type="button" data-close>Скасувати</button><button type="button" class="primary" id="edTelSave">Зберегти</button></div>`, () => {
    const inp = document.getElementById('edTel'), save = document.getElementById('edTelSave');
    save.onclick = async () => {
      save.disabled = true; save.textContent = 'Зберігаємо…'; stepEl.querySelector('.err')?.remove();
      const r = await api('phone', { placeId: p.placeId, name: p.name, street: p.street, house: p.house, phone: inp.value.trim() });
      if (!r.ok) { save.disabled = false; save.textContent = 'Зберегти'; inp.insertAdjacentHTML('afterend', `<p class="err">${esc(r.error)}</p>`); return; }
      p.tel = r.phone || undefined; editInstant = r.built !== false;
      dlg.close(); map.closePopup();
      say(`${r.phone ? `Номер ${telText(r.phone)} збережено` : 'Номер прибрано'}. Для всіх оновиться ${whenText()}.`, 7000);
    };
    inp.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); save.click(); } };
  });
  dlg.showModal();
});
// години від власника (колонка hours): головніші за Google. Щодня однаково або окремо по днях; порожній день = вихідний
const WD = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'], WD_ORDER = [1, 2, 3, 4, 5, 6, 0];
function dayHours(p) { // [[з, до] | null] × 7; перерву зводимо до «від першого відкриття до останнього закриття»
  const out = Array(7).fill(null);
  for (const [s, e] of p.h || []) {
    if (e - s >= WEEK) return out.map(() => ['00:00', '00:00']);
    const d = Math.floor(s / 1440) % 7;
    out[d] = [out[d] ? out[d][0] : hhmm(s), hhmm(e)];
  }
  return out;
}
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-hrs]'); if (!b) return;
  const p = PLACES[+b.dataset.hrs], cur = dayHours(p), same = cur.every(x => String(x) === String(cur[0]));
  if (isMobile()) panel.dataset.open = 'false';
  document.getElementById('edTitle').textContent = 'Години роботи';
  const row = (key, label, v) => `<div class="hrow" data-d="${key}"><span>${label}</span><input type="time" aria-label="${label}: з" value="${v ? v[0] : ''}"><i>–</i><input type="time" aria-label="${label}: до" value="${v ? v[1] : ''}"></div>`;
  showStep(`<p class="hint">${esc(p.name)}: ${esc(p.city)}, ${esc(shortStreet(p.street))}, ${esc(p.house)}</p>
    <div id="edAll"${same ? '' : ' hidden'}>${row('all', 'Щодня', cur[0])}</div>
    <div id="edDays"${same ? ' hidden' : ''}>${WD_ORDER.map(d => row(d, WD[d], cur[d])).join('')}<p class="hint">Порожній день – вихідний.</p></div>
    <button type="button" class="link" id="edSplit">${same ? 'Різні години по днях' : 'Однаково щодня'}</button>
    <div class="acts"><button type="button" data-close>Скасувати</button><button type="button" class="primary" id="edHrsSave">Зберегти</button></div>`, () => {
    const all = document.getElementById('edAll'), days = document.getElementById('edDays'), split = document.getElementById('edSplit'), save = document.getElementById('edHrsSave');
    const get = el => [...el.querySelectorAll('input')].map(i => i.value);
    split.onclick = () => {
      const toDays = days.hidden, from = toDays ? get(all) : get(days.querySelector('.hrow'));
      (toDays ? days : all).querySelectorAll('.hrow').forEach(r => r.querySelectorAll('input').forEach((inp, k) => { inp.value = from[k]; }));
      days.hidden = !toDays; all.hidden = toDays; split.textContent = toDays ? 'Однаково щодня' : 'Різні години по днях';
    };
    save.onclick = async () => {
      stepEl.querySelector('.err')?.remove();
      const err = t => stepEl.querySelector('.acts').insertAdjacentHTML('beforebegin', `<p class="err">${esc(t)}</p>`);
      const rows = [...(days.hidden ? all : days).querySelectorAll('.hrow')].map(r => ({ d: r.dataset.d, v: get(r) }));
      if (rows.some(r => !r.v[0] !== !r.v[1])) return err('Вкажіть і відкриття, і закриття.');
      const set = rows.filter(r => r.v[0]);
      const hours = set.map(r => `${r.d === 'all' ? 'щодня' : WD[r.d]} ${r.v.join('–')}`).join('; ');
      save.disabled = true; save.textContent = 'Зберігаємо…';
      const r = await api('hours', { placeId: p.placeId, name: p.name, street: p.street, house: p.house, hours });
      if (!r.ok) { save.disabled = false; save.textContent = 'Зберегти'; return err(r.error); }
      if (r.h.length) { p.h = r.h; delete p.st; } else if (!p.placeId) delete p.h; // прибрали: години з Google повернуться зі збіркою
      editInstant = r.built !== false;
      dlg.close(); map.closePopup(); renderList();
      say(`${r.h.length ? 'Години збережено' : p.placeId ? 'Повернемо години з Google' : 'Години прибрано'}. Для всіх оновиться ${whenText()}.`, 7000);
    };
  });
  dlg.showModal();
});
if (EDIT_KEY && cfg.editApi) {
  api('check').then(r => {
    if (!r.ok) { say(r.error, 9000); try { localStorage.removeItem(EDIT_STORE); } catch (e) { /* */ } return; }
    // абонплату не продовжено: карта працює для всіх, а редагування для власника вимкнене (ключ лишаємо: продовжить, і все повернеться)
    if (r.frozen) { document.documentElement.classList.add('frozen'); say(r.message, 15000, r.contact && { href: r.contact, text: 'Продовжити' }); return; }
    editOn = true; editInstant = r.instant !== false; setFlags(r.flags);
    ['addBtn', 'fabAdd'].forEach(id => { const b = document.getElementById(id); b.hidden = false; b.onclick = openAdd; });
    if (r.stats) ['statsBtn', 'fabStats'].forEach(id => { const b = document.getElementById(id); b.hidden = false; b.onclick = openStats; });
    const eb = document.getElementById('embedBtn'); eb.hidden = false; eb.onclick = openEmbed;
    if (cfg.about && cfg.about.taps && cfg.about.barList) { const bb = document.getElementById('barsBtn'); bb.hidden = false; bb.onclick = openBarList; }
    if (cfg.about) { const db = document.getElementById('drinkBtn'); db.hidden = false; db.onclick = () => openAbout(true); }
    tapsReady();
    if (cfg.about && cfg.about.taps) api('found').then(x => { found = x.ok && x.found || []; tapsReady(); });
  });
} else if (EDIT_KEY) say('Редагування поки недоступне.', 7000);

/* ---------- «Детальніше»: про компанію і напої (client.json → about; напої веде власник, worker/drinks.mjs) ---------- */
const aboutDlg = document.getElementById('aboutDlg'), aboutBody = document.getElementById('aboutBody');
const ICONS = {
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  bottle: '<path d="M9 3h6M10 3v4.5L7.5 11v9.5h9V11L14 7.5V3"/><path d="M7.5 14h9"/>',
};
const factIcon = k => `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[k] || ''}</svg>`;
let drinks = null;
function tapsReady() { if (!BAR_PAGE && editOn && drinks && cfg.about && cfg.about.taps && !aboutDlg.open && !document.querySelector('dialog[open]')) { if (staleTaps().length) askTaps(); else askFound(); } } // питаємо, коли є і ключ, і відмітки
/** Перемикачі адмінки (worker/accounts.mjs) головніші за client.json: діють одразу, без збірки */
function setFlags(f) {
  if (!f || !cfg.about) return;
  cfg.about.guests = f.guests; cfg.about.barList = f.barList;
  ['aboutBtn', 'aboutMini'].forEach(id => { document.getElementById(id).hidden = !f.showcase; });
}
async function loadDrinks() {
  if (!cfg.editApi) return [];
  try { const j = await (await fetch(`${cfg.editApi}/api/drinks?client=${encodeURIComponent(cfg.id)}`)).json(); if (j.ok) { taps = j.taps || []; sips = j.sips || []; setFlags(j.flags); } return j.ok ? j.drinks : []; }
  catch (e) { return []; }
}
const drinkCard = d => `<article class="drink" data-id="${esc(d.id)}"${!editOn && placesWith(d) ? ` data-find="${esc(d.id)}"` : ''}>
  ${d.photo ? `<img src="${esc(d.photo)}" alt="" loading="lazy">` : '<div class="nophoto"></div>'}
  <div><h4>${esc(d.title)}</h4>${d.style ? `<span class="tag">${esc(d.style)}</span>` : ''}
  ${d.abv || d.volume ? `<p class="meta">${[d.abv && `Алк. ${esc(d.abv)}`, d.volume && esc(d.volume)].filter(Boolean).join(' <i>|</i> ')}</p>` : ''}
  ${d.text ? `<p>${esc(d.text)}</p>` : ''}${findBtn(d)}</div>
  ${editOn ? `<button class="del" data-del="${esc(d.id)}" aria-label="Прибрати напій">×</button>` : ''}</article>`;
function renderDrinks() {
  const box = document.getElementById('drinks'); if (!box) return;
  if (!drinks) { box.innerHTML = '<p class="hint">Завантажую напої…</p>'; return; }
  box.innerHTML = drinks.map(drinkCard).join('') + (editOn ? '<button class="drink add" id="drinkAdd">+ Додати напій</button>' : '');
  if (!drinks.length && !editOn) box.closest('.drinks-sec').hidden = true;
}
function renderAbout() {
  const A = cfg.about;
  document.getElementById('aboutTitle').textContent = A.title;
  aboutBody.innerHTML = `<div class="co"><img src="${esc(document.querySelector('.head img').getAttribute('src'))}" alt="">
      <p class="lead">${esc(A.lead)}</p></div>
    ${A.facts.length ? `<ul class="facts">${A.facts.map(f => `<li>${factIcon(f.icon)}<span>${esc(f.text)}</span></li>`).join('')}</ul>` : ''}
    <p class="atext">${esc(A.text)}</p>
    <section class="drinks-sec"><h3><span>✦</span>${esc(A.drinksTitle)}</h3><div class="drinks${A.big ? ' big' : ''}" id="drinks"></div></section>`;
  renderDrinks();
}
/* «Що тут є»: які напої з вітрини стоять у точці (about.taps, worker/taps.mjs). Відмічає власник; гість бачить дату, а відмітки,
   старші за три тижні, не бачить зовсім: застарілий список гірший за жодного. Немає відміток – немає й кнопок. */
const TAPS_DAYS = 21;
var taps = [];
// Відмітки гостей з Untappd (cfg.about.auto, build/untappd.mjs, раз на два тижні): тільки там, де власник сам нічого не відмітив
var sips = []; // «П'ю тут»: відмітки гостей карти (worker/sips.mjs)
const autoKey = s => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
function autoTaps() {
  if (!drinks) return [];
  const A = cfg.about && cfg.about.auto, own = new Set(taps.map(t => t.place)), ids = new Map(drinks.map(d => [autoKey(d.title), d.id]));
  return [...(A ? A.taps.filter(t => !own.has(t.place) && ids.has(autoKey(t.title))).map(t => ({ place: t.place, drink: ids.get(autoKey(t.title)), at: t.at, auto: true })) : []),
    // гості карти: де є список власника, лише освіжають його дату
    ...sips.filter(s => !own.has(s.place) || taps.some(t => t.place === s.place && t.drink === s.drink)).map(s => ({ place: s.place, drink: s.drink, at: s.at, guest: true }))];
}
const tapAge = t => Math.max(0, Math.round((Date.parse(new Date(window.__beermapNow || Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })) - Date.parse(t.at)) / 864e5));
function freshTaps(f) { return cfg.about && cfg.about.taps && taps ? [...taps, ...autoTaps()].filter(t => f(t) && tapAge(t) <= TAPS_DAYS) : []; }
const agoText = n => n === 0 ? 'сьогодні' : n === 1 ? 'вчора' : `${n} ${plural(n, 'день', 'дні', 'днів')} тому`;
function tapsBtn(p) {
  const n = new Set(freshTaps(t => t.place === p.id).map(t => t.drink)).size;
  return n ? `<button class="taps" data-taps="${PLACES.indexOf(p)}">${p.type === 'bar' ? 'Що тут ллють' : 'Що тут є'}<i>${n}</i></button>` : '';
}
const placesWith = d => new Set(freshTaps(t => t.drink === d.id && PLACES.some(p => p.id === t.place)).map(t => t.place)).size;
function findBtn(d) {
  if (!cfg.about.taps) return '';
  const n = placesWith(d);
  if (editOn) return `<button class="find" data-where="${esc(d.id)}">Де стоїть<i>${n}</i></button>`;
  return n ? `<button class="find" data-find="${esc(d.id)}">Де знайти<i>${n}</i></button>` : '';
}
function openTaps(p) {
  const list = freshTaps(t => t.place === p.id), got = new Set(list.map(t => t.drink)); count('taps', p.id);
  document.getElementById('aboutTitle').textContent = p.name;
  aboutBody.innerHTML = `<p class="atext tapsnote">Оновлено ${agoText(Math.min(...list.map(tapAge)))}. ${!list.some(t => !t.auto && !t.guest) ? `За відмітками гостей ${[list.some(t => t.guest) && 'цієї карти', list.some(t => t.auto) && `на <a href="${esc(cfg.about.auto.url)}" target="_blank" rel="noopener">Untappd</a>`].filter(Boolean).join(' та ')}: сорти могли змінитися.` : esc(cfg.about.tapsNote || 'За даними виробника й закладу: асортимент міг змінитися.')}</p>
    <div class="drinks${cfg.about.big ? ' big' : ''} ro">${drinks.filter(d => got.has(d.id)).map(drinkCard).join('')}</div>`;
  if (isMobile()) panel.dataset.open = 'false';
  aboutDlg.showModal();
}
/* «П'ю тут»: гість відмічає, що п'є в цій точці, і це одразу бачать інші. Відстань рахує сам телефон, координати нікуди не йдуть. */
const SIP_KM = 0.3;
const sipBtn = p => !editOn && cfg.about && cfg.about.guests && cfg.editApi && drinks && drinks.length ? `<button class="sip" data-sip="${PLACES.indexOf(p)}">${p.type === 'bar' ? 'П\'ю тут' : 'Беру тут'} ${esc(cfg.about.sip)}</button>` : '';
// спершу точно; якщо в приміщенні GPS мовчить – приблизно (Wi-Fi). Після «ви не тут» стару точку не беремо: людина могла щойно дійти
const whereNow = fresh => new Promise((ok, no) => {
  if (!navigator.geolocation) return no({});
  const maximumAge = fresh ? 0 : 60000;
  navigator.geolocation.getCurrentPosition(ok, e => e.code === 1 ? no(e) : navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: false, timeout: 8000, maximumAge }), { enableHighAccuracy: true, timeout: 9000, maximumAge });
});
function openSip(p) {
  const here = new Set(freshTaps(t => t.place === p.id).map(t => t.drink)), bar = p.type === 'bar';
  document.getElementById('aboutTitle').textContent = bar ? 'Що п\'єте?' : 'Що берете?';
  aboutBody.innerHTML = `<p class="atext tapsnote">${esc(p.name)}. Торкніться, і інші побачать, що це тут є. Працює, коли ви поруч.</p>
    <div class="picks sips">${[...drinks].sort((a, b) => here.has(b.id) - here.has(a.id)).map(x => `<button type="button" class="pick btl" data-pick="${esc(x.id)}">${x.photo ? `<img src="${esc(x.photo)}" alt="" loading="lazy">` : ''}<b>${esc(x.title)}</b></button>`).join('')}</div>
    <div class="tapsave" id="sipMsg" hidden></div>`;
  let fresh = false; const msg = document.getElementById('sipMsg'), btns = aboutBody.querySelectorAll('[data-pick]');
  const tell = t => { msg.hidden = !t; msg.innerHTML = t ? `<p class="err">${esc(t)}</p>` : ''; };
  btns.forEach(b => b.onclick = async () => {
    tell(''); btns.forEach(x => { x.disabled = true; }); b.setAttribute('aria-busy', 'true');
    const free = t => { btns.forEach(x => { x.disabled = false; }); b.removeAttribute('aria-busy'); tell(t); };
    let pos; try { pos = await whereNow(fresh); }
    catch (e) { return free(e.code === 1 ? 'Дозвольте геолокацію: так карта знає, що ви справді тут. Вона нікуди її не передає.' : 'Не вдалося визначити, де ви. Спробуйте ще раз.'); }
    const c = pos.coords; if (km([c.latitude, c.longitude], p.c) - Math.min(c.accuracy || 0, 500) / 1000 > SIP_KM) { fresh = true; return free('Схоже, ви не тут. Відмітити можна, коли ви поруч.'); }
    const r = await api('sip', { place: p.id, drink: b.dataset.pick });
    if (!r.ok) return free(r.error);
    sips = r.sips; aboutDlg.close(); map.closePopup(); say(`Дякуємо! Тепер усі бачать: «${drinks.find(d => d.id === b.dataset.pick).title}» тут є.`, 6000);
  });
  if (isMobile()) panel.dataset.open = 'false';
  aboutBody.scrollTop = 0; aboutDlg.showModal();
}
/* Власник підтверджує, що нічого не змінилось: у картці однією кнопкою, а давні відмітки (два тижні, за тиждень до того,
   як вони зникнуть у гостей) карта сама питає при вході: «Ще актуально?» Так / Ні. */
const TAPS_ASK = 14;
const oldest = p => Math.max(-1, ...taps.filter(t => t.place === p.id).map(tapAge));
function okBtn(p) {
  const n = oldest(p);
  return n < 0 ? '' : n === 0 ? '<span class="okd">✓ Актуально сьогодні</span>' : `<button class="rm okb" data-tapsok="${PLACES.indexOf(p)}">✓ Усе актуально</button>`;
}
async function confirmTaps(list) {
  const r = await api('taps', { confirm: list.map(p => p.id) });
  if (r.ok) taps = r.taps; else say(r.error, 9000);
  return r.ok;
}
const staleTaps = () => PLACES.filter(p => !removed.has(p) && oldest(p) >= TAPS_ASK).sort((a, b) => oldest(b) - oldest(a));
function askTaps() {
  const list = staleTaps();
  if (!list.length) { if (aboutDlg.open) { aboutDlg.close(); say('Дякуємо, все підтверджено!', 5000); askFound(); } return; }
  document.getElementById('aboutTitle').textContent = 'Ще актуально?';
  const names = p => drinks.filter(d => taps.some(t => t.place === p.id && t.drink === d.id)).map(d => esc(d.title)).join(', ');
  aboutBody.innerHTML = `<p class="atext tapsnote">Ці відмітки давно не оновлювали. Через три тижні гості перестають їх бачити.</p>
    <div class="asks">${list.map(p => `<div class="ask"><div><b>${esc(p.name)}</b><small>${esc(p.city)}, ${esc(shortStreet(p.street))}, ${esc(p.house)} · ${agoText(oldest(p))}</small><p>${names(p)}</p></div>
      <div class="yn"><button type="button" data-yes="${PLACES.indexOf(p)}">Так</button><button type="button" data-no="${PLACES.indexOf(p)}">Ні</button></div></div>`).join('')}</div>
    ${list.length > 1 ? '<div class="tapsave"><button type="button" class="primary" id="askAll">Усе актуально</button></div>' : ''}`;
  const go = async (b, ps) => { aboutBody.querySelectorAll('button').forEach(x => x.disabled = true); b.textContent = '…'; await confirmTaps(ps); askTaps(); };
  aboutBody.querySelectorAll('[data-yes]').forEach(b => b.onclick = () => go(b, [PLACES[+b.dataset.yes]]));
  aboutBody.querySelectorAll('[data-no]').forEach(b => b.onclick = () => editTaps({ p: PLACES[+b.dataset.no], then: askTaps }));
  const all = document.getElementById('askAll'); if (all) all.onclick = () => go(all, list);
  if (!aboutDlg.open) aboutDlg.showModal();
}
/** Бари з Untappd, яких немає на карті (worker/found.mjs): «Так» веде у звичайне додавання точки, «Ні» більше не питаємо */
let found = [], backToFound = false;
function askFound() {
  if (!found.length) { if (aboutDlg.open) aboutDlg.close(); return; }
  document.getElementById('aboutTitle').textContent = found.length === 1 ? 'Ваш напій випили в новому місці' : 'Ваші напої випили в нових місцях';
  aboutBody.innerHTML = `<p class="atext tapsnote">Гості відмітили це на Untappd, а на вашій карті цих місць немає. Додати?</p>
    <div class="asks">${found.map((x, i) => `<div class="ask"><div><b>${esc(x.name)}</b><small>${esc(x.address)}${x.address ? ' · ' : ''}${agoText(tapAge(x))}</small><p>${x.beers.map(esc).join(', ')}</p></div>
      <div class="yn"><button type="button" data-yes="${i}">Так</button><button type="button" data-no="${i}">Ні</button></div></div>`).join('')}</div>`;
  aboutBody.querySelectorAll('[data-no]').forEach(b => b.onclick = async () => {
    const x = found[+b.dataset.no]; b.disabled = true; b.textContent = '…';
    const r = await api('found-done', { venue: x.venue }); if (!r.ok) { b.disabled = false; b.textContent = 'Ні'; say(r.error, 7000); return; }
    found = found.filter(y => y !== x); askFound();
  });
  aboutBody.querySelectorAll('[data-yes]').forEach(b => b.onclick = async () => {
    asking = found[+b.dataset.yes]; backToFound = true; aboutDlg.close();
    document.getElementById('edTitle').textContent = 'Додати точку'; if (isMobile()) panel.dataset.open = 'false'; dlg.showModal();
    showStep(`<p class="hint">Шукаємо «${esc(asking.name)}» у Google…</p>`);
    const x = asking, r = await api('found-find', { venue: x.venue }); if (asking !== x) return;
    if (!r.ok) return stepUrl(r.error);
    if (r.place && r.place.existing === 'active') { found = found.filter(y => y !== x); api('found-done', { venue: x.venue }); }
    choose(r, '', `Котрий із них «${x.name}»?`);
  });
  if (!aboutDlg.open) aboutDlg.showModal();
  aboutBody.scrollTop = 0;
}
const barText = (p, token) => `Вітаю! Це посилання, щоб відмічати, що з «${cfg.name}» зараз є у вас (${p.name}). Торкніться пляшок і збережіть, гості одразу побачать на карті: ${cfg.pageUrl}?bar=${token}`;
/** Власник: усі бари списком, біля кожного «Надіслати» (client.json → about.barList). Месенджер і чат він обирає сам */
const barTexts = {}; // готові повідомлення цього відвідування: ключ сервер показує один раз
async function openBarList() {
  document.getElementById('aboutTitle').textContent = 'Посилання для барів';
  aboutBody.innerHTML = '<p class="hint">Хвилинку…</p>'; if (isMobile()) panel.dataset.open = 'false'; if (!aboutDlg.open) aboutDlg.showModal();
  const r = await api('bar-links'); if (!r.ok) { aboutBody.innerHTML = `<p class="err">${esc(r.error)}</p>`; return; }
  const have = new Set(r.places), cities = {}; PLACES.filter(x => !removed.has(x)).forEach(x => (cities[x.city] ??= []).push(x));
  const share = navigator.share && isMobile(), verb = share ? 'Надіслати' : 'Скопіювати';
  aboutBody.innerHTML = `<p class="atext tapsnote">Надішліть кожному бару його посилання, і список пива він вестиме сам. Змінити він може тільки свою точку.</p>
    ${Object.entries(cities).map(([c, xs]) => `<h3 class="pcity">${esc(c)}</h3><div class="bars">${xs.map(x => `<div class="bar"><div><b>${esc(x.name)}</b><small>${esc(shortStreet(x.street))}, ${esc(x.house)}</small><small class="st"></small></div><button type="button" data-send="${PLACES.indexOf(x)}"></button></div>`).join('')}</div>`).join('')}`;
  aboutBody.scrollTop = 0;
  aboutBody.querySelectorAll('[data-send]').forEach(b => {
    const p = PLACES[+b.dataset.send], st = b.closest('.bar').querySelector('.st'); let sure = false;
    const face = () => { const old = have.has(p.id) && !barTexts[p.id]; b.className = have.has(p.id) ? 'again' : ''; b.textContent = have.has(p.id) ? 'Ще раз' : verb; b.disabled = false; st.className = 'st done'; st.textContent = have.has(p.id) ? (old ? '✓ Посилання вже є' : share ? '✓ Посилання готове' : '✓ Скопійовано') : ''; };
    face();
    b.onclick = async () => {
      if (have.has(p.id) && !barTexts[p.id] && !sure) { sure = true; st.className = 'st err'; st.textContent = 'Старе посилання перестане працювати'; b.textContent = 'Створити нове'; return; }
      if (!barTexts[p.id]) { b.disabled = true; b.textContent = '…'; const x = await api('bar-link', { place: p.id }); if (!x.ok) { face(); st.className = 'st err'; st.textContent = x.error; return; } barTexts[p.id] = barText(p, x.token); have.add(p.id); }
      try { if (share) await navigator.share({ text: barTexts[p.id] }); else await navigator.clipboard.writeText(barTexts[p.id]); face(); }
      catch (e) { face(); if (e.name !== 'AbortError') { st.className = 'st'; st.textContent = 'Готово, торкніться ще раз'; b.className = ''; b.textContent = verb; } } // Safari просить новий дотик після мережі
    };
  });
}
/** Власник дає бармену посилання на його точку. Ключ показуємо один раз: нове посилання вимикає старе */
async function openBarLink(p, make) {
  document.getElementById('aboutTitle').textContent = `Посилання для ${isBar(p) ? 'бару' : 'магазину'}`;
  const show = html => { aboutBody.innerHTML = html; if (!aboutDlg.open) aboutDlg.showModal(); aboutBody.scrollTop = 0; };
  const go = async body => { show('<p class="hint">Хвилинку…</p>'); return api(body.list ? 'bar-links' : 'bar-link', { place: p.id, ...body }); };
  const head = `<p class="atext"><b>${esc(p.name)}</b>, ${esc(p.city)}, ${esc(shortStreet(p.street))}, ${esc(p.house)}</p>`;
  if (isMobile()) panel.dataset.open = 'false';
  if (!make) {
    const r = await go({ list: true }); if (!r.ok) return show(`<p class="err">${esc(r.error)}</p>`);
    if (r.places.includes(p.id)) {
      show(`${head}<p class="atext tapsnote">Для цієї точки посилання вже є. Якщо створити нове, старе перестане працювати.</p>
        <div class="tapsave"><button type="button" class="ghost" id="barOff">Вимкнути</button> <button type="button" class="primary" id="barNew">Створити нове</button></div>`);
      document.getElementById('barNew').onclick = () => openBarLink(p, true);
      document.getElementById('barOff').onclick = async () => { const x = await go({ remove: true }); if (!x.ok) return show(`<p class="err">${esc(x.error)}</p>`); aboutDlg.close(); say('Посилання вимкнено.', 5000); };
      return;
    }
  }
  const r = await go({}); if (!r.ok) return show(`<p class="err">${esc(r.error)}</p>`);
  const text = barText(p, r.token);
  show(`${head}<p class="atext tapsnote">Надішліть це ${isBar(p) ? 'бармену' : 'продавцю'}. Він зможе змінити тільки свою точку: ні інших точок, ні вітрини, ні статистики не побачить.</p>
    <textarea class="barmsg" rows="8" readonly>${esc(text)}</textarea>
    <div class="tapsave"><button type="button" class="primary" id="barCopy">${navigator.share && isMobile() ? 'Надіслати' : 'Скопіювати'}</button></div>`);
  const b = document.getElementById('barCopy');
  b.onclick = async () => {
    if (navigator.share && isMobile()) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(text); b.textContent = 'Скопійовано ✓'; } catch (e) { const t = aboutBody.querySelector('.barmsg'); t.focus(); t.select(); b.textContent = 'Виділено, скопіюйте'; }
  };
}
/** Відкрили посилання бару: показуємо тільки його точку й одразу список */
async function startBar() {
  if (!BAR_KEY || (editOn && !BAR_PAGE) || !cfg.editApi || !cfg.about || !cfg.about.taps) return;
  const r = await api('bar', { bar: BAR_KEY });
  if (!r.ok) { if (BAR_PAGE) barNote('', r.error, r.status !== 403); if (r.status === 403) { try { localStorage.removeItem(BAR_STORE); } catch (e) { /* */ } BAR_KEY = null; } return; }
  barPlace = PLACES.find(p => p.id === r.place) || null;
  if (!barPlace) { if (BAR_PAGE) barNote('', 'Цієї точки вже немає на карті. Напишіть пивоварні.'); return; }
  if (!BAR_PAGE) return;
  if (drinks.length) editTaps({ p: barPlace, bar: true }); else barNote(barPlace.name, 'Не вдалося завантажити пиво. Спробуйте ще раз.', true);
}
/** Сторінка бармена: повідомлення замість списку (завантаження, помилка, збережено) */
function barNote(title, text, retry, saved) {
  document.getElementById('aboutTitle').textContent = title || cfg.name;
  const link = barPlace ? `${location.pathname}?place=${encodeURIComponent(barPlace.id)}` : location.pathname;
  aboutBody.innerHTML = `<div class="barnote">${saved ? '<span class="barok">✓</span>' : ''}<p>${esc(text)}</p>${saved ? '<button type="button" class="primary" id="barAgain">Змінити список</button>' : ''}
    ${retry ? '<button type="button" class="primary" id="barRetry">Спробувати ще</button>' : ''}${retry === undefined ? '' : `<a href="${esc(link)}">Подивитися на карті</a>`}</div>`;
  const a = document.getElementById('barAgain'); if (a) a.onclick = () => editTaps({ p: barPlace, bar: true });
  const b = document.getElementById('barRetry'); if (b) b.onclick = () => location.reload();
  if (!aboutDlg.open) aboutDlg.showModal();
}
const isBar = p => p.type === 'bar';
/** Власник: тапом відмічає пляшки в точці або точки для пляшки */
function editTaps({ p, d, then, bar }) {
  const on = new Set((p ? freshTaps(t => (t.auto || t.guest) && t.place === p.id).concat(taps) : taps).filter(t => p ? t.place === p.id : t.drink === d.id).map(t => p ? t.drink : t.place));
  document.getElementById('aboutTitle').textContent = p ? p.name : d.title;
  const pick = (id, html, cls) => `<button type="button" class="pick ${cls}" data-pick="${esc(id)}" aria-pressed="${on.has(id)}">${html}</button>`;
  const cities = {}; if (d) PLACES.filter(x => !removed.has(x)).forEach(x => (cities[x.city] ??= []).push(x));
  aboutBody.innerHTML = `<p class="atext tapsnote">${bar ? `${isBar(p) ? 'Торкніться того, що зараз на кранах.' : 'Торкніться того, що зараз є.'} Нічого не змінилось? Просто збережіть, і дата оновиться.` : p ? 'Торкніться того, що зараз тут є.' : 'Торкніться місць, де це зараз є.'} Гості бачать відмітки три тижні, збереження оновлює дату.</p>
    ${p ? (drinks.length ? `<div class="picks">${drinks.map(x => pick(x.id, `${x.photo ? `<img src="${esc(x.photo)}" alt="" loading="lazy">` : ''}<b>${esc(x.title)}</b>`, 'btl')).join('')}</div>` : '<p class="hint">Спершу додайте напої у вітрину.</p>')
      : Object.entries(cities).map(([c, xs]) => `<h3 class="pcity">${esc(c)}</h3><div class="plist">${xs.map(x => pick(x.id, `<b>${esc(x.name)}</b><small>${esc(shortStreet(x.street))}, ${esc(x.house)}</small>`, 'plc')).join('')}</div>`).join('')}
    <div class="tapsave"><button type="button" class="primary" id="tapSave">Зберегти</button></div>`;
  aboutBody.scrollTop = 0;
  aboutBody.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { const id = b.dataset.pick; on.has(id) ? on.delete(id) : on.add(id); b.setAttribute('aria-pressed', on.has(id)); });
  const save = document.getElementById('tapSave');
  save.onclick = async () => {
    save.disabled = true; save.textContent = 'Зберігаємо…';
    const r = await api(bar ? 'bar' : 'taps', bar ? { bar: BAR_KEY, drinks: [...on] } : p ? { place: p.id, drinks: [...on] } : { drink: d.id, places: [...on] });
    if (!r.ok) { save.disabled = false; save.textContent = 'Зберегти'; save.insertAdjacentHTML('beforebegin', `<p class="err">${esc(r.error)}</p>`); return; }
    taps = r.taps; if (then) return then(); if (BAR_PAGE) return barNote(p.name, 'Збережено: гості вже бачать на карті.', false, true); aboutDlg.close(); map.closePopup(); say('Збережено: гості вже бачать.', 5000);
  };
  if (!aboutDlg.open) aboutDlg.showModal();
}
const onlyEl = document.getElementById('only');
function showOnly(id) {
  onlyDrink = id; const d = id && drinks.find(x => x.id === id);
  onlyEl.hidden = !d; if (d) onlyEl.innerHTML = `${esc(d.title)}<i>×</i>`;
  map.closePopup(); applyFilterToMarkers(); renderList();
  const pts = d ? PLACES.filter(matches).map(p => p.c) : [];
  if (!d) { clearTrail(); return; }
  // одразу найближче місце з цим напоєм: якщо людину вже знайшли – ведемо, якщо ні – питаємо, а поки показуємо всі
  if (pts.length && me) { setMe(me); return; }
  if (pts.length) { map.flyToBounds(pts, { ...pad(70), maxZoom: 15, duration: .8 }); say(`«${d.title}»: ${pts.length} ${plural(pts.length, 'місце', 'місця', 'місць')} на карті.`, 7000); locateMe(true); }
}
onlyEl.onclick = () => showOnly(null);
document.addEventListener('click', e => {
  const b = e.target.closest('[data-taps],[data-sip],[data-barlink],[data-mybar],[data-tapsedit],[data-tapsok],[data-find],[data-where]'); if (!b || (b.dataset.find && b.closest('.ro'))) return;
  const D = b.dataset;
  if (D.taps) openTaps(PLACES[+D.taps]);
  else if (D.sip) openSip(PLACES[+D.sip]);
  else if (D.barlink) openBarLink(PLACES[+D.barlink]);
  else if (D.mybar) editTaps({ p: barPlace, bar: true });
  else if (D.tapsedit) editTaps({ p: PLACES[+D.tapsedit] });
  else if (D.tapsok) { b.disabled = true; confirmTaps([PLACES[+D.tapsok]]).then(ok => { b.disabled = false; if (ok) { map.closePopup(); say('Підтверджено: дата оновлена.', 5000); } }); }
  else if (D.where) editTaps({ d: drinks.find(x => x.id === D.where) });
  else { aboutDlg.close(); showOnly(D.find); }
});
let aboutSeen = false; // у статистику: раз за відвідування, а не кожне натискання
async function openAbout(add) {
  if (!add && !aboutSeen) { aboutSeen = true; count('drinks'); }
  if (isMobile()) panel.dataset.open = 'false';
  renderAbout(); aboutDlg.showModal();
  if (!drinks) { drinks = await loadDrinks(); renderDrinks(); }
  if (add && editOn) drinkForm();
}
// фото зменшуємо в браузері: на телефоні знімки по 5–10 МБ, на карту досить 800 px
async function shrinkPhoto(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 800 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}
function drinkForm(msg = '') {
  const box = document.getElementById('drinks');
  box.innerHTML = `<form class="dform" id="dform">
    <label class="ph"><input type="file" id="dPhoto" accept="image/*" hidden><span id="dPhotoView">+ Фото напою</span></label>
    <div><input id="dTitle" placeholder="Назва, наприклад Classic Mead" maxlength="60" required>
    <input id="dStyle" placeholder="Стиль: Мед • класичний" maxlength="40">
    <div class="two"><input id="dAbv" placeholder="Алкоголь: 12%" maxlength="10"><input id="dVol" placeholder="Об'єм: 0,375 л" maxlength="12"></div>
    <textarea id="dText" rows="3" placeholder="Коротко про смак" maxlength="400"></textarea>
    ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
    <div class="acts"><button type="button" id="dCancel">Скасувати</button><button class="primary" id="dSave">Додати</button></div></div></form>`;
  let photo = '';
  document.getElementById('dPhoto').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { photo = await shrinkPhoto(f); document.getElementById('dPhotoView').innerHTML = `<img src="${photo}" alt="">`; }
    catch (err) { photo = ''; document.getElementById('dPhotoView').textContent = 'Не вдалося відкрити фото'; }
  };
  document.getElementById('dCancel').onclick = renderDrinks;
  document.getElementById('dform').onsubmit = async e => {
    e.preventDefault();
    const v = id => document.getElementById(id).value.trim(), btn = document.getElementById('dSave');
    btn.disabled = true; btn.textContent = 'Зберігаю…';
    const r = await api('drink-add', { title: v('dTitle'), style: v('dStyle'), abv: v('dAbv'), volume: v('dVol'), text: v('dText'), photo });
    if (!r.ok) { btn.disabled = false; btn.textContent = 'Додати'; say(r.error, 9000); return; }
    drinks = await loadDrinks(); renderDrinks(); say(`«${r.drink.title}» додано: його вже бачать усі.`, 6000);
  };
  document.getElementById('dTitle').focus();
}
aboutBody.addEventListener('click', async e => {
  if (e.target.closest('#drinkAdd')) return drinkForm();
  const del = e.target.closest('[data-del]'); if (!del) return;
  const d = drinks.find(x => x.id === del.dataset.del);
  if (!d || !confirm(`Прибрати «${d.title}» з карти?`)) return;
  const r = await api('drink-remove', { id: d.id });
  if (!r.ok) { say(r.error, 9000); return; }
  drinks = drinks.filter(x => x !== d); renderDrinks();
});
document.getElementById('aboutClose').onclick = () => aboutDlg.close();
if (BAR_PAGE) { aboutDlg.addEventListener('cancel', e => e.preventDefault()); document.querySelector('.about-top').insertAdjacentHTML('afterbegin', `<img class="barlogo" src="${esc(document.querySelector('.head img').getAttribute('src'))}" alt="">`); barNote('', 'Завантажуємо…'); }
aboutDlg.addEventListener('click', e => { if (e.target === aboutDlg && !BAR_PAGE) aboutDlg.close(); }); // клік повз вікно закриває
if (cfg.about && cfg.about.taps) loadDrinks().then(d => { drinks = d; tapsReady(); startBar(); const m = markers.find(m => m.isPopupOpen()); if (m) m.getPopup().update(); }); // відмітки потрібні ще до відкриття вітрини: кнопка в картці
if (cfg.about) ['aboutBtn', 'aboutMini'].forEach(id => {
  const b = document.getElementById(id); b.hidden = false; b.onclick = () => openAbout();
  if (cfg.about.button) { b.textContent = cfg.about.button; b.removeAttribute('aria-label'); b.classList.add('labeled'); } // «Наше пиво» помітніше за кружок ⓘ
});

/* ---------- статистика для пивоварні (лише власник, за 30 днів) ---------- */
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c; };
async function openStats() {
  if (isMobile()) panel.dataset.open = 'false';
  document.getElementById('edTitle').textContent = 'Статистика';
  showStep('<p class="hint">Рахуємо…</p>');
  dlg.showModal();
  const r = await api('stats', { days: 30 });
  if (!r.ok) { showStep(`<p class="err">${esc(r.error)}</p><div class="acts"><button type="button" data-close>Закрити</button></div>`); return; }
  const T = r.totals, max = Math.max(1, ...r.byDay.map(d => d.n));
  const byId = Object.fromEntries(PLACES.map(p => [p.id, p]));
  const card = (n, label) => `<div class="stat"><b>${n}</b><small>${label}</small></div>`;
  const top = (list, title) => list && list.length ? `<h3 class="sh">${title}</h3><ol class="top">${list.map(x => { const p = byId[x.place];
      return `<li><span>${esc(p ? p.name : x.place)}${p ? `<small>${esc(p.city)}, ${esc(shortStreet(p.street))}, ${esc(p.house)}</small>` : ''}</span><b>${x.n}</b></li>`; }).join('')}</ol>` : '';
  showStep(`<p class="hint">За останні 30 днів. Без cookies: лише лічильники, хто саме відкривав, не знаємо.</p>
    <div class="stats">${card(T.open, plural(T.open, 'відкриття', 'відкриття', 'відкриттів') + ' карти')}${card(T.route, plural(T.route, 'маршрут', 'маршрути', 'маршрутів'))}
      ${card(T.share, 'поділилися')}${card(T.near, '«Що поруч»')}${cfg.order ? card(T.order || 0, 'перейшли замовити') : ''}${PLACES.some(p => p.tel) ? card(T.call || 0, plural(T.call || 0, 'дзвінок', 'дзвінки', 'дзвінків') + ' у магазини') : ''}${cfg.about ? card(T.drinks || 0, `«${esc(cfg.about.button || 'Детальніше')}»`) : ''}${cfg.about && cfg.about.taps ? card(T.taps || 0, '«Що тут ллють»') : ''}</div>
    ${r.byDay.length ? `<div class="bars" aria-label="Відкриття по днях">${r.byDay.map(d => `<i style="height:${Math.max(4, Math.round(d.n / max * 100))}%" title="${esc(d.day)}: ${d.n}"></i>`).join('')}</div>` : ''}
    ${top(r.topCalls, 'Куди найчастіше дзвонять')}${top(r.topRoutes, 'Куди найчастіше будують маршрут')}
    <p class="more"><button type="button" class="link" id="edToEmbed">Карта на ваш сайт: код для вставки</button></p>
    <div class="acts"><button type="button" class="primary" data-close>Закрити</button></div>`, () => { document.getElementById('edToEmbed').onclick = () => { dlg.close(); openEmbed(); }; });
}

/* ---------- карта на сайт пивоварні: готовий код для вставки ---------- */
function embedCode(h) {
  const src = `${cfg.pageUrl}?embed=1`;
  return `<iframe src="${src}" title="${esc(document.title)}" style="width:100%;height:${h}px;border:0;border-radius:16px" loading="lazy" allow="geolocation; clipboard-write"></iframe>`;
}
function openEmbed() {
  if (isMobile()) panel.dataset.open = 'false';
  document.getElementById('edTitle').textContent = 'Карта на ваш сайт';
  showStep(`<p class="hint">Скопіюйте код і вставте на свій сайт: у Tilda це блок «HTML-код» (T123), у Wix «Embed HTML», у WordPress блок «Custom HTML». Карта оновлюється сама, як і тут.</p>
    <div class="row" role="group" aria-label="Висота">${[480, 600, 720].map(h => `<button type="button" class="chip" data-h="${h}" aria-pressed="${h === 600}">${h}px</button>`).join(' ')}</div>
    <textarea id="edEmbed" rows="4" readonly></textarea>
    <div class="acts"><button type="button" data-close>Закрити</button><button type="button" class="primary" id="edCopy">Скопіювати код</button></div>`, () => {
    const ta = document.getElementById('edEmbed'); ta.value = embedCode(600);
    stepEl.querySelectorAll('[data-h]').forEach(b => b.onclick = () => { stepEl.querySelectorAll('[data-h]').forEach(x => x.setAttribute('aria-pressed', x === b)); ta.value = embedCode(+b.dataset.h); });
    const copy = document.getElementById('edCopy');
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(ta.value); copy.textContent = 'Скопійовано ✓'; setTimeout(() => { copy.textContent = 'Скопіювати код'; }, 2500); }
      catch (e) { ta.focus(); ta.select(); copy.textContent = 'Виділено: Ctrl+C'; }
    };
  });
  dlg.showModal();
}

/* ---------- доставка: кнопка в панелі, якщо в клієнта є магазин або застосунок ---------- */
const orderEl = document.getElementById('order');
if (cfg.order) { orderEl.href = cfg.order.url; orderEl.textContent = cfg.order.label; orderEl.hidden = false; }
document.addEventListener('click', e => { if (e.target.closest('a.order, a.act')) count('order'); }, true);

/* ---------- лічильники відвідувань: тільки на справжньому сайті, без власника й автотестів ---------- */
const COUNT = (() => {
  if (!cfg.editApi || EDIT_KEY || BAR_KEY) return false; // власник своїми переглядами статистику не накручує
  // карта-приклад, вбудована в наш же сайт (лендинг dekupyty.com), не рахується; на сайті самого клієнта рахується
  try { if (window.top !== window && window.top.location.origin === location.origin) return false; } catch (e) { /* чужий сайт: батька не видно, рахуємо */ }
  if (window.__beermapCountAnywhere) return true; // для автотестів
  try { return !navigator.webdriver && location.origin === new URL(cfg.pageUrl).origin; } catch (e) { return false; }
})();
function count(kind, place) {
  if (!COUNT) return;
  const body = JSON.stringify({ client: cfg.id, kind, ...(place && { place }) });
  try { navigator.sendBeacon(`${cfg.editApi}/api/hit`, body); } catch (e) { /* статистика не важливіша за карту */ }
}
count('open');
document.addEventListener('click', e => { const a = e.target.closest('a.go, a.call'); if (a) count(a.matches('.call') ? 'call' : 'route', a.dataset.id); }, true);

/* ---------- поділитися точкою: посилання ?place=<id> відкриває саме її ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('button.share'); if (!b) return;
  const p = PLACES.find(x => x.id === b.dataset.share); if (!p) return;
  count('share', p.id);
  const url = `${cfg.pageUrl || location.origin + location.pathname}?place=${encodeURIComponent(p.id)}`;
  const title = `${p.name}: ${p.city}, ${shortStreet(p.street)}, ${p.house}`;
  // системне меню «Поділитися» тільки на телефоні; на комп'ютері (і якщо меню немає) копіюємо
  if (navigator.share && isMobile()) { try { await navigator.share({ title, url }); return; } catch (err) { if (err.name === 'AbortError') return; } }
  try {
    await navigator.clipboard.writeText(url);
    b.textContent = 'Скопійовано ✓'; setTimeout(() => { b.textContent = 'Поділитися'; }, 2500); // видно на самій кнопці
  } catch (err) {
    // вбудовані браузери Telegram/Instagram: буфер заборонений, prompt() не показується. Даємо поле з посиланням
    const inp = document.createElement('input');
    inp.className = 'share-url'; inp.readOnly = true; inp.value = url; inp.setAttribute('aria-label', 'Посилання на точку');
    b.replaceWith(inp); inp.focus(); inp.select();
  }
});
const URL_PLACE = new URLSearchParams(location.search).get('place');
const placeIdx = URL_PLACE ? PLACES.findIndex(p => p.id === URL_PLACE) : -1;
if (placeIdx >= 0) { cancelIntro(); setActive(placeIdx, true); }

// для автотестів
window.__beermap = { map, cluster, markers, places: PLACES, cities, pad, get introDone() { return introDone || userMoved; } };
})();
