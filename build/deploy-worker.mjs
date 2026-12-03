// Публикация Cloudflare Worker «beermap-edit» (кнопка «Додати точку») и его секретов.
//   node build/deploy-worker.mjs
// Нужны CLOUDFLARE_API_TOKEN (право Workers Scripts: Edit) и CLOUDFLARE_ACCOUNT_ID.
// Секреты воркера берутся из окружения: GOOGLE_PLACES_API_KEY, GOOGLE_SERVICE_ACCOUNT_JSON, DISPATCH_TOKEN (необязателен).
// Адрес воркера пишется в GITHUB_OUTPUT (url=...), сборка карт вшивает его в страницу.
import { spawnSync } from 'node:child_process';
import { writeFileSync, rmSync, appendFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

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
console.log(`Секреты воркера: ${Object.keys(secrets).join(', ') || 'нет'}${secrets.DISPATCH_TOKEN ? '' : ' (без DISPATCH_TOKEN: новые точки подхватит проверка таблиц раз в 10 минут)'}`);

// живой воркер отвечает
let ok = false;
for (let i = 0; i < 10 && !ok; i++) {
  try { ok = (await (await fetch(url, { signal: AbortSignal.timeout(10000) })).json()).service === 'beermap-edit'; } catch { /* ещё раскатывается */ }
  if (!ok) await new Promise(r => setTimeout(r, 6000));
}
if (!ok) die(`${url} не отвечает`);
console.log(`✓ воркер: ${url}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `url=${url}\n`);
