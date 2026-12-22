// Сторож архитектуры: клиент = данные. Никакого кода в папках клиентов, все клиенты на одном шаблоне.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { listClients, loadClient, CLIENTS_DIR } from '../../build/config.mjs';
import { loadModes, renderLanding } from '../../build/landing.mjs';

const ALLOWED = new Set(['.json', '.jpg', '.jpeg', '.png', '.svg', '.webp']);

test('в папках клиентов только client.json и картинки', () => {
  for (const id of listClients({ includeDrafts: true })) {
    for (const f of readdirSync(join(CLIENTS_DIR, id), { recursive: true })) {
      const ext = extname(String(f)).toLowerCase();
      if (!ext) continue; // подпапка
      assert.ok(ALLOWED.has(ext), `${id}/${f}: в папке клиента нельзя хранить ${ext} (код живёт в template/ и build/)`);
      if (ext === '.json') assert.equal(String(f), 'client.json', `${id}/${f}: единственный json клиента это client.json`);
    }
  }
});

test('client.json не содержит кода и не подменяет шаблон', () => {
  for (const id of listClients({ includeDrafts: true })) {
    const raw = readFileSync(join(CLIENTS_DIR, id, 'client.json'), 'utf8');
    assert.ok(!/<script|function\s*\(|=>|template\//i.test(raw), `${id}: в client.json код или путь к шаблону`);
    loadClient(id); // и он валиден
  }
});

test('лендинг: режимы без внешних скриптов, полные тексты, живые карты существующих клиентов', () => {
  const modes = loadModes();
  const keys = Object.keys(modes.pivo.texts).sort();
  for (const [id, m] of Object.entries(modes)) {
    assert.deepEqual(Object.keys(m.texts).sort(), keys, `${id}: набор текстов отличается от пивного`);
    assert.ok(!listClients({ includeDrafts: true }).includes(m.path), `путь /${m.path}/ занят клиентом`);
    const html = renderLanding(id, modes);
    assert.ok(!/<script\b/i.test(html), 'лендинг статический, без скриптов и трекеров');
    assert.ok(!html.includes('{{') && !html.includes('—'), `${id}: пустая подстановка или длинное тире`);
    assert.ok(!listClients({ includeDrafts: true }).includes('promo'), 'путь /promo/ занят клиентом');
    assert.ok(html.length < 60_000, `${id}: страница ${html.length} байт, медиа держим файлами в landing/promo`);
    const files = [...html.matchAll(/(?:https:\/\/dekupyty\.com)?\/(promo\/[\w./-]+)/g)].map(x => x[1]);
    assert.ok(files.some(f => f.endsWith('.mp4')), `${id}: нет ролика`);
    for (const f of files) assert.ok(existsSync(`landing/${f}`), `${id}: нет файла landing/${f}`);
    const maps = [...html.matchAll(/src="\/([a-z0-9-]+)\/\?embed=1"/g)];
    assert.ok(maps.length, `${id}: нет примера карты`);
    for (const [, c] of maps) assert.ok(listClients().includes(c), `в лендинге пример ${c}, а такого клиента нет`);
  }
  assert.ok(!/броварн|пивовар|ваше пиво|🍺/i.test(renderLanding('kava').replace(/<style>[\s\S]*<\/style>/, '')), 'в кофейном режиме осталось пиво');
});
