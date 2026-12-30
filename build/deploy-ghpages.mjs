// Хранилище сайта и старые адреса.
//   node build/deploy-ghpages.mjs nizashcho-myla [loca-deserta ...]
// 1. Ветка `site`: полный сайт, каждый клиент в своей папке. Обновляются только переданные клиенты:
//    у клиента, чья сборка упала, остаётся прошлая версия. Отсюда публикуется https://dekupyty.com (deploy-site.mjs).
// 2. Ветка `gh-pages` (GitHub Pages, zhutler.github.io/BeerMap): только переадресации на dekupyty.com,
//    с сохранением ?city= / ?place= / ?edit=, чтобы старые QR и ссылки продолжали работать.
// Запускается в GitHub Actions (нужны GITHUB_REPOSITORY и право contents: write).
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync, writeFileSync, existsSync, readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadClient } from './config.mjs';
import { SITE_URL } from './render.mjs';
import { writeLanding, loadModes } from './landing.mjs';
import { writeSearchFiles } from './seo.mjs';

/** Страница-переадресация: JS сохраняет query и hash, meta refresh и ссылка на случай без JS. */
export function redirectHtml(target) {
  const t = JSON.stringify(target);
  return `<!doctype html><html lang="uk"><meta charset="utf-8"><title>Карта переїхала</title>
<meta name="robots" content="noindex"><link rel="canonical" href="${target}">
<script>location.replace(${t} + location.search + location.hash)</script>
<meta http-equiv="refresh" content="0;url=${target}">
<p>Карта переїхала: <a href="${target}">${target}</a></p>
`;
}

const git = (...a) => execFileSync('git', a, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim();
const fetchBranch = b => { try { git('fetch', '--depth', '1', 'origin', b); return true; } catch { return false; } };
function commitPush(dir, branch, msg) {
  git('-C', dir, 'add', '-A');
  if (!git('-C', dir, 'status', '--porcelain')) return false;
  git('-C', dir, '-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'commit', '-q', '-m', msg);
  git('-C', dir, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`); // полное имя: ветки site при первом запуске ещё нет
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ids = process.argv.slice(2).filter(id => loadClient(id).githubPages);
  if (!ids.length) { console.log('Нечего публиковать'); process.exit(0); }
  const repo = process.env.GITHUB_REPOSITORY; // Zhutler/BeerMap
  if (!repo) { console.error('Нет GITHUB_REPOSITORY: скрипт для GitHub Actions'); process.exit(1); }
  const [owner, name] = repo.split('/');
  const oldBase = `https://${owner.toLowerCase()}.github.io/${name}/`;

  // --- 1. ветка site (при первом запуске берём содержимое из gh-pages: там последние удачные версии всех клиентов)
  const site = '.site';
  rmSync(site, { recursive: true, force: true });
  if (fetchBranch('site')) git('worktree', 'add', '--detach', site, 'FETCH_HEAD');
  else if (fetchBranch('gh-pages')) git('worktree', 'add', '--detach', site, 'FETCH_HEAD');
  else git('worktree', 'add', '--orphan', '-b', 'new-site', site);
  for (const id of ids) {
    rmSync(join(site, id), { recursive: true, force: true });
    cpSync(join('dist', id), join(site, id), { recursive: true });
    rmSync(join(site, id, '_headers'), { force: true }); // общий _headers кладёт deploy-site
  }
  rmSync(join(site, '.nojekyll'), { force: true });
  const clients = readdirSync(site, { withFileTypes: true })
    .filter(d => d.isDirectory() && existsSync(join(site, d.name, 'build.json')))
    .map(d => ({ id: d.name, title: (readFileSync(join(site, d.name, 'index.html'), 'utf8').match(/<title>([^<]*)<\/title>/) || [])[1] || d.name }));
  writeFileSync(join(site, 'index.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Де купити: карти пивоварень</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px}</style>
<h1>Де купити</h1><ul>${clients.map(c => `<li><a href="${c.id}/">${c.title}</a></li>`).join('')}</ul>\n`);
  // Главная dekupyty.com: лендинг продукта (landing/). Старый адрес /landing/ переадресует на главную
  if (existsSync('landing/index.html')) {
    rmSync(join(site, 'promo'), { recursive: true, force: true });
    writeLanding(site); // главная (пиво), /kava/ и их ролики в /promo/
    rmSync(join(site, 'landing'), { recursive: true, force: true });
    mkdirSync(join(site, 'landing'), { recursive: true });
    writeFileSync(join(site, 'landing', 'index.html'), redirectHtml(`${SITE_URL}/`));
  }
  // Каталог «Крафтові броварні України» (dekupyty.com/brovarni/): собирается после клиентов, если есть броварни
  if (existsSync(join('dist', 'brovarni', 'index.html'))) {
    rmSync(join(site, 'brovarni'), { recursive: true, force: true });
    cpSync(join('dist', 'brovarni'), join(site, 'brovarni'), { recursive: true });
    rmSync(join(site, 'brovarni', '_headers'), { force: true });
  }
  // Админка сервиса (dekupyty.com/admin/): список клиентов и заморозка за неуплату; ключ только у владельца сервиса
  if (existsSync('admin/index.html')) {
    rmSync(join(site, 'admin'), { recursive: true, force: true });
    mkdirSync(join(site, 'admin'), { recursive: true });
    cpSync('admin/index.html', join(site, 'admin', 'index.html'));
    cpSync('admin/pdf.mjs', join(site, 'admin', 'pdf.mjs')); // отчёты в PDF
    for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) cpSync(join('node_modules', 'pdfjs-dist', 'legacy', 'build', f), join(site, 'admin', 'pdfjs', f));
  }
  console.log(`Поиск: ${writeSearchFiles(site, SITE_URL, Object.values(loadModes()).map(m => m.path)).join(', ')}`); // robots.txt, sitemap.xml
  console.log(commitPush(site, 'site', `Публикация: ${ids.join(', ')}`) ? `site: обновлено ${ids.join(', ')}` : 'site: изменений нет');

  // --- 2. gh-pages: только переадресации на dekupyty.com
  const gh = '.ghpages';
  rmSync(gh, { recursive: true, force: true });
  if (fetchBranch('gh-pages')) git('worktree', 'add', '--detach', gh, 'FETCH_HEAD');
  else git('worktree', 'add', '--orphan', '-b', 'new-gh-pages', gh);
  for (const f of readdirSync(gh)) if (f !== '.git') rmSync(join(gh, f), { recursive: true, force: true });
  writeFileSync(join(gh, '.nojekyll'), '');
  writeFileSync(join(gh, 'index.html'), redirectHtml(`${SITE_URL}/`));
  for (const c of clients) { mkdirSync(join(gh, c.id), { recursive: true }); writeFileSync(join(gh, c.id, 'index.html'), redirectHtml(`${SITE_URL}/${c.id}/`)); }
  console.log(commitPush(gh, 'gh-pages', 'Переадресация на dekupyty.com') ? 'gh-pages: переадресации обновлены' : 'gh-pages: изменений нет');
  git('worktree', 'remove', '--force', site);
  git('worktree', 'remove', '--force', gh);

  // GitHub собирает Pages ~1 минуту. Там только переадресации: ждём их проверку только ночью, днём не задерживаем публикацию
  if (process.env.GITHUB_EVENT_NAME !== 'schedule') { console.log('gh-pages: проверка переадресаций ночью'); process.exit(0); }
  let failed = 0;
  for (const id of ids) {
    const url = `${oldBase}${id}/`, want = `${SITE_URL}/${id}/`;
    let ok = false, last = '';
    for (let i = 0; i < 16 && !ok; i++) {
      try { const html = await (await fetch(url, { signal: AbortSignal.timeout(15000), cache: 'no-store' })).text(); ok = html.includes(`location.replace(${JSON.stringify(want)}`); last = ok ? '' : 'ещё старая страница'; }
      catch (e) { last = e.message; }
      if (!ok) await new Promise(r => setTimeout(r, 15000));
    }
    if (ok) console.log(`✓ ${url} → ${want}`); else { console.error(`✗ ${url}: ${last}`); failed++; }
  }
  process.exit(failed ? 1 : 0);
}
