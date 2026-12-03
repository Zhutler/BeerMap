// Публикация всего сайта на свой домен https://dekupyty.com (Cloudflare Pages, проект «dekupyty»).
//   node build/deploy-site.mjs [id ...]   (id = только что собранные клиенты, их проверяем на живом сайте)
// Источник: ветка gh-pages (там у каждого клиента последняя удачная версия), поэтому запускать ПОСЛЕ deploy-ghpages.
// Нужны CLOUDFLARE_API_TOKEN (Pages: Edit; для домена ещё зона: DNS Edit) и CLOUDFLARE_ACCOUNT_ID.
import { execFileSync, spawnSync } from 'node:child_process';
import { rmSync, writeFileSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DOMAIN, SITE_PROJECT, ensurePagesDomain } from './cloudflare.mjs';

const ids = process.argv.slice(2);
const git = (...a) => execFileSync('git', a, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim();
const wrangler = (...a) => spawnSync('npx', ['--yes', 'wrangler@4', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const die = m => { console.error(`✗ ${m}`); process.exit(1); };

// 1. Снимок ветки gh-pages
const dir = mkdtempSync(join(tmpdir(), 'site-'));
git('fetch', '--depth', '1', 'origin', 'gh-pages');
execFileSync('sh', ['-c', `git archive FETCH_HEAD | tar -x -C "${dir}"`], { stdio: 'inherit' });
rmSync(join(dir, '.nojekyll'), { force: true });
writeFileSync(join(dir, '_headers'), `/*
  Cache-Control: no-cache
/*/vendor/*
  ! Cache-Control
  Cache-Control: public, max-age=86400
`); // «! Cache-Control» снимает no-cache общего правила, иначе Cloudflare склеит оба значения


// 2. Проект и публикация
const created = wrangler('pages', 'project', 'create', SITE_PROJECT, '--production-branch', 'main');
if (created.status === 0) console.log(`Создан проект Pages «${SITE_PROJECT}»`);
else if (!/already exists|8000002/i.test(created.stderr + created.stdout)) die(created.stderr || created.stdout);
const d = wrangler('pages', 'deploy', dir, '--project-name', SITE_PROJECT, '--branch', 'main', '--commit-dirty=true');
process.stdout.write(d.stdout);
if (d.status !== 0) die(d.stderr);
rmSync(dir, { recursive: true, force: true });

// 3. Домен
let domainOk = false;
try { console.log(`Домен: ${await ensurePagesDomain(SITE_PROJECT, DOMAIN)}`); domainOk = true; }
catch (e) { console.error(`✗ домен ${DOMAIN}: ${e.message}`); }

// 4. Живая проверка: свежие страницы на своём домене (сертификат для нового домена выпускается до ~15 минут)
const base = domainOk ? `https://${DOMAIN}` : `https://${SITE_PROJECT}.pages.dev`;
let failed = 0;
for (const id of ids) {
  if (!existsSync(join('dist', id, 'index.html'))) continue;
  const want = readFileSync(join('dist', id, 'index.html'), 'utf8');
  let ok = false, last = '';
  for (let i = 0; i < 20 && !ok; i++) {
    try {
      const r = await fetch(`${base}/${id}/`, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
      const html = await r.text();
      ok = r.ok && html === want;
      last = ok ? '' : `HTTP ${r.status}${r.ok ? ', ещё старая версия' : ''}`;
    } catch (e) { last = [e.message, e.cause?.code].filter(Boolean).join(' / '); }
    if (!ok) await new Promise(res => setTimeout(res, 15000));
  }
  if (ok) console.log(`✓ ${id} → ${base}/${id}/`);
  else { console.error(`✗ ${id}: ${base}/${id}/ (${last})`); failed++; }
}
process.exit(failed || !domainOk ? 1 : 0);
