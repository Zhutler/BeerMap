// Личная ссылка владельца для кнопки «Додати точку».
//   npm run edit-link -- <id>
// Создаёт новый ключ, в client.json кладёт только его хеш (editKeyHash): репозиторий публичный.
// Старая ссылка перестаёт работать (после влития в main). Ссылку отдать владельцу пивоварни.
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLIENTS_DIR, loadClient } from './config.mjs';

import { SITE_URL as SITE } from './render.mjs';
export { SITE };

export function newEditKey() {
  const key = randomBytes(15).toString('base64url');
  return { key, hash: createHash('sha256').update(key).digest('hex') };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const id = process.argv[2];
  if (!id) { console.error('Использование: npm run edit-link -- <id>'); process.exit(2); }
  loadClient(id);
  const path = join(CLIENTS_DIR, id, 'client.json');
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const { key, hash } = newEditKey();
  raw.editKeyHash = hash;
  writeFileSync(path, JSON.stringify(raw, null, 2) + '\n');
  console.log('Если ссылку уже выдавали в админке, действует она (worker/accounts.mjs): новую делайте там же.');
  console.log(`Ключ обновлён в ${path} (заработает после влития в main).\nСсылка владельца:\n${SITE}/${id}/?edit=${key}`);
}
