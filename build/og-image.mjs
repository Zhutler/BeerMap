// Картинка-превью ссылки (Telegram, Instagram, Viber): 1200×630, лого + заголовок в цветах клиента.
//   npm run og -- <id>     → clients/<id>/og.jpg и images.og в client.json
// Делается один раз при подключении клиента (и при смене лого/заголовка), это данные клиента, а не код.
// Нужен ImageMagick (convert) и шрифт DejaVu Sans (есть в Ubuntu).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLIENTS_DIR, loadClient } from './config.mjs';
import { SITE_URL } from './render.mjs';

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const FONT_REG = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';

export function ogArgs(c, out) {
  const k = c.colors, logo = join(c.dir, c.images.logo);
  return [
    '-size', '1200x630', `xc:${k.cream}`,
    // лого слева, как в шапке карты: в круге с кольцом или (logoShape: "free") своей формы целиком
    ...(c.logoShape === 'free'
      ? ['(', logo, '-background', 'none', '-resize', '320x320', '-gravity', 'center', '-extent', '320x320', ')',
        '-gravity', 'NorthWest', '-geometry', '+80+155', '-compose', 'Over', '-composite']
      : ['(', logo, '-alpha', 'set', '-resize', '300x300^', '-gravity', 'center', '-extent', '300x300',
        '(', '-size', '300x300', 'xc:none', '-fill', 'white', '-draw', 'circle 150,150 150,1', ')',
        '-compose', 'DstIn', '-composite', ')',
        '-gravity', 'NorthWest', '-geometry', '+90+165', '-compose', 'Over', '-composite',
        '-fill', 'none', '-stroke', k.navy, '-strokewidth', '8', '-draw', 'circle 240,315 240,161', '-stroke', 'none']),
    // заголовок и подзаголовок справа
    '(', '-background', 'none', '-fill', k.navy, '-font', FONT, '-size', '660x220', '-gravity', 'West', `caption:${c.texts.heading}`, ')',
    '-gravity', 'NorthWest', '-geometry', '+450+150', '-composite',
    '(', '-background', 'none', '-fill', k.gold, '-font', FONT_REG, '-size', '660x90', '-gravity', 'NorthWest', `caption:${c.texts.subheading}`, ')',
    '-gravity', 'NorthWest', '-geometry', '+450+385', '-composite',
    // адрес внизу и полоса фирменного цвета
    '-fill', k.orange, '-draw', 'rectangle 0,600 1200,630',
    '-fill', k.muted, '-font', FONT_REG, '-pointsize', '26', '-gravity', 'SouthEast', '-annotate', '+60+52', SITE_URL.replace(/^https:\/\//, '') + `/${c.id}`,
    '-strip', '-quality', '86', out,
  ];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const id = process.argv[2];
  if (!id) { console.error('Использование: npm run og -- <id>'); process.exit(2); }
  const c = loadClient(id);
  const out = join(c.dir, 'og.jpg');
  const r = spawnSync('convert', ogArgs(c, out), { encoding: 'utf8' });
  if (r.status !== 0) { console.error(r.stderr || 'convert не сработал (нужен ImageMagick)'); process.exit(1); }
  const path = join(CLIENTS_DIR, id, 'client.json');
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  raw.images = { ...raw.images, og: 'og.jpg' };
  writeFileSync(path, JSON.stringify(raw, null, 2) + '\n');
  console.log(`Готово: ${out} (1200×630), images.og в ${path}`);
}
