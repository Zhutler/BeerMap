// Отчёт в PDF: таблицу собираем из слов и линий. Фикстуры вымышленные: LibreOffice (по 60 строк на 8 страниц) и печать из браузера (по 50)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readPdf } from '../../admin/pdf.mjs';
import { parseReport } from '../../worker/report.mjs';
const read = async f => parseReport(await readPdf(pdfjs, readFileSync(`tests/fixtures/report/${f}.pdf`)));
const LONG = '65012, Одеська обл., м. Одеса, вул. Рішельєвська, буд. 68, приміщення 101';
for (const [f, what] of [['lines', 'с линейками'], ['plain', 'без линеек, перенос по центру']]) test(`PDF ${what}: колонки, переносы и страницы`, async () => {
  const r = await read(f); assert.deepEqual([r.rows.length, r.noAddress, r.cols], [60, 0, { name: 2, address: 3, alt: 1 }]);
  assert.deepEqual(r.rows.slice(0, 4).map(x => [x.name, x.addr, !!x.legal]), [['Salty Horse 0', 'м. Одеса, вул. Канатна, 27', false], ['Ржавий Краб 1', 'Одеса, вул. Гаванна 7', false], ['Вигаданий П.П.', LONG, true], ['Пивний магазин з дуже довгою назвою 3', 'Одеса, вул. Академіка Корольова, 79', false]]);
  r.rows.slice(4).forEach((x, i) => assert.ok(x.addr.endsWith(`/${i + 4}`), `${i}: ${x.addr}`));
});
for (const [f, what] of [['print-lines', 'строка разрезана концом страницы, шапка повторяется'], ['print-plain', 'без линеек и без чисел']]) test(`PDF из браузера: ${what}`, async () => {
  const r = await read(f); assert.deepEqual([r.rows.length, r.noAddress], [50, 0]);
  r.rows.forEach((x, i) => assert.deepEqual([x.name, x.addr], [['Salty Horse', `Одеса, вул. Канатна, 27/${i}`], ['Пивний магазин з дуже-дуже довгою назвою', `${LONG}/${i}`], ['Крила', `Одеса, вул. Академіка Корольова, 79/${i}`]][i % 3]));
});
