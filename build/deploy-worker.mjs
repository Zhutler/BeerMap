// Публикация Cloudflare Worker «beermap-edit» (кнопка «Додати точку») и его секретов.
//   node build/deploy-worker.mjs
// Нужны CLOUDFLARE_API_TOKEN (право Workers Scripts: Edit) и CLOUDFLARE_ACCOUNT_ID.
// Секреты воркера берутся из окружения: GOOGLE_PLACES_API_KEY, GOOGLE_SERVICE_ACCOUNT_JSON, DISPATCH_TOKEN (необязателен).
// Адрес воркера пишется в GITHUB_OUTPUT (url=...), сборка карт вшивает его в страницу.
import { spawnSync } from 'node:child_process';
import { writeFileSync, rmSync, appendFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EDIT_HOST, ensureWorkerDomain } from './cloudflare.mjs';

const WRANGLER = 'wrangler@4';
const run = (...args) => spawnSync('npx', ['--yes', WRANGLER, ...args], { cwd: 'worker', encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const die = msg => { console.error(`✗ ${msg}`); process.exit(1); };

const d = run('deploy');
process.stdout.write(d.stdout);
if (d.status !== 0) {
  const err = d.stderr + d.stdout;
  die(/Authentication|10000|permission|9109/i.test(err)
    ? `нет прав на Workers у CLOUDFLARE_API_TOKEN. Нужен токен с правом «Workers Scripts: Edit».\n${err}`
    : err);
}
const url = (d.stdout.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/) || [])[0];
if (!url) die('wrangler не вернул адрес *.workers.dev');

const secrets = Object.fromEntries(['GOOGLE_PLACES_API_KEY', 'GOOGLE_SERVICE_ACCOUNT_JSON', 'DISPATCH_TOKEN']
  .filter(k => process.env[k]).map(k => [k, process.env[k]]));
const dir = mkdtempSync(join(tmpdir(), 'bm-'));
const file = join(dir, 'secrets.json');
try {
  writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
  const s = run('secret', 'bulk', file);
  if (s.status !== 0) die(`секреты воркера: ${s.stderr || s.stdout}`);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`Секреты воркера: ${Object.keys(secrets).join(', ') || 'нет'}${secrets.DISPATCH_TOKEN ? '' : ' (без DISPATCH_TOKEN: новые точки появятся после ночной сборки)'}`);

// живой воркер отвечает
async function alive(u, tries = 10) {
  for (let i = 0; i < tries; i++) {
    try { if ((await (await fetch(u, { signal: AbortSignal.timeout(10000) })).json()).service === 'beermap-edit') return true; } catch { /* ещё раскатывается */ }
    await new Promise(r => setTimeout(r, 6000));
  }
  return false;
}
if (!await alive(url)) die(`${url} не отвечает`);
console.log(`✓ воркер: ${url}`);

// свой домен edit.dekupyty.com: если привязан и отвечает, карты ходят на него (а не на *.workers.dev)
let main = url;
try {
  console.log(`Домен воркера: ${await ensureWorkerDomain('beermap-edit', EDIT_HOST)}`);
  if (await alive(`https://${EDIT_HOST}`, 20)) { main = `https://${EDIT_HOST}`; console.log(`✓ воркер: ${main}`); }
  else console.error(`✗ https://${EDIT_HOST} пока не отвечает (сертификат выпускается до ~15 минут), карты остаются на ${url}`);
} catch (e) { console.error(`✗ домен воркера: ${e.message}`); }
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `url=${main}\n`);
