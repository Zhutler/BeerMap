// Лендинг dekupyty.com: один шаблон landing/index.html, режимы (пиво, кава) в landing/modes.json.
//   node build/landing.mjs [папка]   → <папка>/index.html и <папка>/kava/index.html (по умолчанию dist/landing)
// Ролик и картинки отдельными файлами в landing/promo/<режим>/ (не вшивать в страницу: иначе она весит 7 МБ).
// Новый режим = новый блок в modes.json (тексты, цвета, путь), а не копия страницы.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const loadModes = () => JSON.parse(readFileSync('landing/modes.json', 'utf8'));

export function renderLanding(id, modes = loadModes(), tpl = readFileSync('landing/index.html', 'utf8')) {
  const m = modes[id];
  // палитра – до подстановки текстов, чтобы не перекрасить логотип
  let html = Object.entries(m.palette).reduce((s, [from, to]) => s.replaceAll(from, to), tpl);
  const svg = () => readFileSync(join('landing', `${id}-logo.svg`), 'utf8').trim();
  const special = {
    '@logo': () => svg().replace('<svg ', '<svg aria-hidden="true" '),
    '@favicon': () => `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(svg())}">`,
  };
  html = html.replaceAll('{{@mode}}', id); // значок файлом /icons/<режим>.png: вшитый в страницу Google не показывает
  html = html.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in m.texts)) throw new Error(`landing/modes.json: в режиме ${id} нет «${k}»`);
    return special[m.texts[k]]?.() ?? m.texts[k];
  });
  return html;
}

/** Все режимы в папку сайта: '' → index.html, kava → kava/index.html */
export function writeLanding(out) {
  const modes = loadModes();
  cpSync('landing/promo', join(out, 'promo'), { recursive: true }); // ролики й картинки: promo/<режим>/
  cpSync('landing/icons', join(out, 'icons'), { recursive: true });
  cpSync('landing/icons/favicon.ico', join(out, 'favicon.ico')); // Google и старые браузеры ищут его в корне
  for (const [id, m] of Object.entries(modes)) {
    mkdirSync(join(out, m.path), { recursive: true });
    writeFileSync(join(out, m.path, 'index.html'), renderLanding(id, modes));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] || 'dist/landing';
  writeLanding(out);
  console.log(`Лендинг: ${out}`);
}
