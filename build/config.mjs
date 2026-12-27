// Загрузка client.json с умолчаниями и проверкой.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const CLIENTS_DIR = 'clients';

const DEFAULTS = {
  countries: ['UKR'],
  texts: { filterShop: 'Магазини', filterBar: 'Бари й паби' },
  typeLabels: { shop: 'Магазин', bar: 'Бар / паб' },
  font: { family: 'Montserrat', googleWeights: [500, 600, 700, 800, 900], fallback: '\'Segoe UI\', Roboto, Arial, sans-serif' },
  marker: { shape: 'cap', text: '' },
  cityOrder: [],
};
const COLOR_KEYS = ['cream', 'paper', 'navy', 'navy2', 'orange', 'gold', 'line', 'muted'];
const BASEMAP_KEYS = ['background', 'water', 'park', 'building', 'label'];
const HEX = /^#[0-9a-f]{3,8}$/i;
export const MARKER_SHAPES = ['cap', 'hex', 'drop', 'honey'];

export const listClients = ({ includeDrafts = false } = {}) => readdirSync(CLIENTS_DIR, { withFileTypes: true })
  .filter(d => d.isDirectory() && existsSync(join(CLIENTS_DIR, d.name, 'client.json')))
  .map(d => d.name)
  // черновики (draft: true) ежедневная сборка пропускает; собрать можно явно: node build/build.mjs <id>
  .filter(id => includeDrafts || !JSON.parse(readFileSync(join(CLIENTS_DIR, id, 'client.json'), 'utf8')).draft)
  .sort();

export function loadClient(id) {
  const dir = join(CLIENTS_DIR, id);
  const path = join(dir, 'client.json');
  if (!existsSync(path)) throw new Error(`Нет ${path}`);
  let raw;
  try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { throw new Error(`${path}: битый JSON (${e.message})`); }

  const c = {
    ...DEFAULTS, ...raw,
    texts: { ...DEFAULTS.texts, ...raw.texts },
    typeLabels: { ...DEFAULTS.typeLabels, ...raw.typeLabels },
    font: { ...DEFAULTS.font, ...raw.font },
    marker: { ...DEFAULTS.marker, ...raw.marker },
    images: { ...raw.images },
  };
  c.id = id;
  c.dir = dir;
  c.texts.mobileHeading ??= c.texts.heading;
  c.texts.panelLabel ??= `Де купити ${c.name}`;
  c.texts.logoAlt ??= c.name;

  const errs = [];
  if (!c.name) errs.push('name');
  for (const k of ['title', 'heading', 'subheading']) if (!c.texts[k]) errs.push(`texts.${k}`);
  if (!c.images.logo) errs.push('images.logo');
  for (const [k, f] of Object.entries(c.images)) if (f && !existsSync(join(dir, f))) errs.push(`images.${k}: нет файла ${f}`);
  for (const k of COLOR_KEYS) if (!HEX.test(c.colors?.[k] ?? '')) errs.push(`colors.${k}`);
  for (const k of BASEMAP_KEYS) if (!HEX.test(c.basemap?.[k] ?? '')) errs.push(`basemap.${k}`);
  for (const t of ['shop', 'bar']) if (!HEX.test(c.marker.colors?.[t] ?? '')) errs.push(`marker.colors.${t}`);
  if (!MARKER_SHAPES.includes(c.marker.shape)) errs.push(`marker.shape «${c.marker.shape}» (есть: ${MARKER_SHAPES.join(', ')})`);
  if (!Array.isArray(c.countries) || !c.countries.length) errs.push('countries');
  // Шрифт заголовков (необязательно): font.heading = { family, googleWeights? } – только заголовок панели и плашка на телефоне
  if (c.font.heading != null && !c.font.heading?.family) errs.push('font.heading.family');
  // Каталог «Крафтові броварні України» (необязательно): точки клиента в слое «Де випити» только с его согласия
  if (c.catalog != null && typeof c.catalog !== 'boolean') errs.push('catalog: true/false');
  // Свой значок отдельной точки (необязательно): { "<id точки>": "картинка в папке клиента" }
  for (const [k, f] of Object.entries(c.markers || {})) if (typeof f !== 'string' || !existsSync(join(dir, f))) errs.push(`markers.${k}: нет файла ${f}`);
  // Поиск (необязательно): страница видна в Google (build/seo.mjs), по умолчанию закрыта
  if (c.search != null && typeof c.search !== 'boolean') errs.push('search: true/false');
  // Доставка/интернет-магазин (необязательно): кнопка «Замовити з доставкою» на карте
  // «Детальніше» (необязательно): about.lead + about.text, факты с иконками; напитки владелец ведёт сам (worker/drinks.mjs)
  if (c.about != null) {
    if (!c.about.lead || !c.about.text) errs.push('about.lead и about.text');
    if (c.about.taps != null && typeof c.about.taps !== 'boolean') errs.push('about.taps: true/false');
    const u = c.about.untappd;
    if (u != null && (!c.about.taps || !/^(w\/[a-z0-9-]+\/\d+|[A-Za-z0-9_-]{2,60})$/.test(u.page || '') || Object.values(u.names || {}).some(v => typeof v !== 'string'))) errs.push('about.untappd: { page, names } и about.taps: true');
    if (c.about.barList != null && (typeof c.about.barList !== 'boolean' || (c.about.barList && !c.about.taps))) errs.push('about.barList: true/false, потрібно about.taps: true');
    if (c.about.guests != null && typeof c.about.guests !== 'boolean') errs.push('about.guests: true/false');
    if (c.about.view != null && c.about.view !== 'big') errs.push('about.view: "big" или убрать');
    if ((c.about.button || '').length > 14) errs.push('about.button: до 14 символов (плашка на телефоне)');
    for (const f of c.about.facts || []) if (!['calendar', 'pin', 'bottle'].includes(f.icon) || !f.text) errs.push('about.facts: { icon: calendar|pin|bottle, text }');
  }
  if (c.order != null && !/^https:\/\/\S+$/.test(c.order.url || '')) errs.push('order.url (ссылка https на магазин или приложение)');
  if (c.editKeyHash != null && !/^[0-9a-f]{64}$/.test(c.editKeyHash)) errs.push('editKeyHash (sha256, создаётся npm run edit-link)');
  if (errs.length) throw new Error(`${path}: не заполнено или неверно: ${errs.join(', ')}`);
  return c;
}
