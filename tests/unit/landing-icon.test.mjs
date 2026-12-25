// Значок сайта отдельным файлом: вшитый в страницу (data:) Google в выдаче не показывает.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadModes, writeLanding } from '../../build/landing.mjs';

test('лендинги ссылаются на значок-файл, он есть, как и favicon.ico в корне', () => {
  const d = mkdtempSync(join(tmpdir(), 'land-'));
  try {
    writeLanding(d);
    assert.equal(readFileSync(join(d, 'favicon.ico')).readUInt16LE(2), 1, 'настоящий .ico');
    for (const m of Object.values(loadModes())) {
      const href = readFileSync(join(d, m.path, 'index.html'), 'utf8').match(/<link rel="icon" type="image\/png"[^>]*href="\/([^"]+)"/)[1];
      assert.ok(existsSync(join(d, href)), href);
    }
  } finally { rmSync(d, { recursive: true }); }
});
