// Быстрая проверка «изменились ли таблицы» (каждые 10 минут): CSV клиента против sheetHash
// в опубликованном build.json. Полная сборка запускается, только если что-то поменялось.
//   node build/changed.mjs   → печатает изменившихся клиентов, в GITHUB_OUTPUT changed=true|false
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { listClients, loadClient } from './config.mjs';
import { fetchCsv } from './sheet.mjs';
import { SITE } from './edit-link.mjs';

export const sheetHash = text => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);

if (import.meta.url === `file://${process.argv[1]}`) {
  const changed = [];
  for (const id of listClients()) {
    try {
      const c = loadClient(id);
      const [csv, live] = await Promise.all([
        fetchCsv(c.sheetCsvUrl, { retries: 1 }),
        fetch(`${SITE}/${id}/build.json`, { cache: 'no-store', signal: AbortSignal.timeout(15000) }).then(r => r.ok ? r.json() : {}).catch(() => ({})),
      ]);
      const h = sheetHash(csv);
      if (h !== live.sheetHash) changed.push({ id, h });
      console.log(`${id}: ${h === live.sheetHash ? 'без изменений' : `изменилась (${live.sheetHash || 'нет хеша'} → ${h})`}`);
    } catch (e) { console.log(`${id}: не проверить (${e.message}), пропуск`); }
  }
  // state: отпечаток изменившихся таблиц. CI запоминает его в кеше, чтобы не пересобирать одно и то же
  // каждые 10 минут, если сборка клиента падает (например, строка с ненайденным адресом)
  const state = sheetHash(changed.map(x => `${x.id}:${x.h}`).join(','));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed.length ? 'true' : 'false'}\nstate=${state}\nclients=${changed.map(x => x.id).join(' ')}\n`);
}
