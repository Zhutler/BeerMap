// PDF → строки таблицы. В PDF таблиц нет, есть слова с координатами и линии: собираем ячейки обратно.
// Есть линейки (так печатает 1С) – ячейка = клетка между ними; нет – колонки по шапке, строки по колонке с числами.
const sum = a => a.reduce((x, y) => x + y, 0);
const by = f => (a, b) => f(a) - f(b);
/** близкие линии → одна; короткие (меньше доли от самой длинной или заданной длины) не считаем */
function cluster(list, share, full) {
  const out = [];
  for (const [v, w] of list.sort(by(x => x[0]))) { const l = out.at(-1); if (l && v - l.v < 2.5) { l.w += w; l.v = v; } else out.push({ v, w }); }
  const min = share * (full ?? Math.max(0, ...out.map(x => x.w)));
  return out.filter(x => x.w >= min).map(x => x.v);
}
/** слова страницы → печатные строки: [{ y, h, chars: [{ c, x0, x1 }] }] (место буквы – на глаз, поровну) */
function toLines(items) {
  const lines = [];
  for (const it of items.filter(i => i.s.trim()).sort(by(i => i.y))) {
    let l = lines.findLast(l => Math.abs(l.y - it.y) < it.h * 0.4);
    if (!l) lines.push(l = { y: it.y, h: it.h, chars: [] });
    const w = it.w / it.s.length; [...it.s].forEach((c, i) => l.chars.push({ c, it, x0: it.x + i * w, x1: it.x + (i + 1) * w }));
  }
  for (const l of lines) l.chars.sort(by(c => c.x0));
  return lines.sort(by(l => l.y));
}
/** слова строки; номер, прижатый вправо, и текст соседней колонки стоят вплотную: режем там, где граница колонок совпала со стыком кусков */
function words(l, cuts = []) {
  const out = []; let w = null;
  for (const c of l.chars) {
    if (!c.c.trim()) { w = null; continue; }
    if (!w || c.x0 - w.x1 > l.h * 0.25 || (w.it !== c.it && cuts.some(x => Math.abs(x - c.x0) < l.h * 0.6))) out.push(w = { s: '', x0: c.x0, x1: c.x1 });
    w.s += c.c; w.x1 = c.x1; w.it = c.it;
  }
  return out;
}
/** куски строки, между которыми широкий пробел */
const segments = l => { const out = []; for (const w of words(l)) { const p = out.at(-1); if (p && w.x0 - p.x1 < l.h * 0.8) { p.s += ` ${w.s}`; p.x1 = w.x1; } else out.push({ ...w }); } return out; };
/** строка → тексты по колонкам: слово целиком туда, где его середина */
const split = (l, cuts) => { const out = Array(cuts.length + 1).fill(''); for (const w of words(l, cuts)) { const i = cuts.filter(x => x < (w.x0 + w.x1) / 2).length; out[i] += (out[i] ? ' ' : '') + w.s; } return out; };

/** строки без линеек: у каждой строки таблицы есть число (№, литры, сумма) – это якорь; переносы раскладываем вокруг якорей */
function rowsByAnchors(lines, cuts) {
  if (!lines.length) return [];
  const n = cuts.length + 1, cells = lines.map(l => split(l, cuts)), num = Array.from({ length: n }, (_, c) => { const t = cells.map(r => r[c]).filter(Boolean); return t.length && t.filter(x => /^[\d\s.,]+$/.test(x)).length / t.length >= 0.7 ? t.length : 0; });
  const col = num.indexOf(Math.max(...num)), join = rows => rows.reduce((a, b) => a.map((x, j) => [x, b[j]].filter(Boolean).join(' ')));
  if (Math.max(...num) < 2) { // чисел нет: между строками таблицы просвет больше, чем между переносами
    const gaps = lines.map((l, i) => (i ? l.y - lines[i - 1].y : 0)), min = Math.min(...gaps.slice(1)), wide = gaps.some(g => g > min * 1.15), out = [];
    cells.forEach((r, i) => { if (!i || (wide ? gaps[i] > min * 1.15 : r.filter(Boolean).length >= Math.max(2, n / 2))) out.push([r]); else out.at(-1).push(r); });
    return out.map(join);
  }
  const isRow = r => r[col];
  const anchors = lines.map((l, i) => i).filter(i => isRow(cells[i])).map(i => lines[i].y);
  if (!anchors.length) return cells;
  // место ячейки относительно якоря: сверху, по центру или снизу – берём то, что лучше всего объясняет всю страницу
  const variants = [ys => ys[0], ys => sum(ys) / ys.length, ys => ys.at(-1)].map(ref => {
    let cost = 0; const rows = anchors.map(() => Array(n).fill(''));
    for (let c = 0; c < n; c++) {
      const L = lines.map((l, i) => ({ y: l.y, h: l.h, s: cells[i][c] })).filter(x => x.s), A = anchors.length;
      // best[a][k]: первые k кусков разложены по первым a строкам
      const best = Array.from({ length: A + 1 }, () => Array(L.length + 1).fill(null)); best[0][0] = { v: 0 };
      for (let a = 1; a <= A; a++) for (let k = 0; k <= L.length; k++) for (let m = 0; m <= Math.min(8, k); m++) {
        if (m > 1 && L[k - m + 1].y - L[k - m].y > L[k - m].h * 1.7) break; // большой просвет – уже другая ячейка
        const p = best[a - 1][k - m]; if (!p) continue;
        const v = p.v + (m ? Math.abs(ref(L.slice(k - m, k).map(x => x.y)) - anchors[a - 1]) + m * 0.1 - 0.1 : 0);
        if (!best[a][k] || v < best[a][k].v - 1e-6) best[a][k] = { v, m };
      }
      let k = L.length; if (!best[A][k]) return { cost: Infinity, rows };
      cost += best[A][k].v;
      for (let a = A; a > 0; a--) { const m = best[a][k].m; rows[a - 1][c] = L.slice(k - m, k).map(x => x.s).join(' '); k -= m; }
    }
    return { cost, rows };
  }).sort(by(x => x.cost));
  return Number.isFinite(variants[0].cost) ? variants[0].rows : cells;
}

/** pages: [{ items: [{ s, x, y, w, h }], lines: [[x0, y0, x1, y1]] }], y вниз */
export function tableFromPages(pages) {
  const out = []; let open = false, head = '', cuts = null; // колонки, найденные по шапке: дальше по страницам шапки может не быть
  const text = pages.map(p => toLines(p.items));
  pages.forEach((p, n) => {
    const lines = text[n], V = p.lines.filter(l => Math.abs(l[0] - l[2]) < 1 && Math.abs(l[1] - l[3]) > 4), H = p.lines.filter(l => Math.abs(l[1] - l[3]) < 1 && Math.abs(l[0] - l[2]) > 4);
    const xs = cluster(V.map(l => [l[0], Math.abs(l[1] - l[3])]), 0.3);
    const ends = V.flatMap(l => [l[1], l[3]]), top = Math.min(...ends), bottom = Math.max(...ends);
    const ys = xs.length > 1 ? cluster(H.map(l => [l[1], Math.abs(l[0] - l[2])]), 0.5, xs.at(-1) - xs[0]) : [];
    if (xs.length > 2 && ys.length > 1) {
      const wasOpen = open; open = ys.at(-1) < bottom - 3; // строка таблицы разрезана концом страницы: продолжение на следующей
      if (ys[0] > top + 3) ys.unshift(top);
      if (open) ys.push(bottom);
      let first = true;
      const inside = lines.filter(l => l.y > ys[0] && l.y < ys.at(-1)), inner = xs.slice(1, -1);
      out.push(...lines.filter(l => l.y <= ys[0]).map(l => [segments(l).map(s => s.s).join(' ')]));
      for (let i = 1; i < ys.length; i++) {
        const band = inside.filter(l => l.y > ys[i - 1] && l.y < ys[i]); if (!band.length) continue;
        // линейки только вокруг таблицы, а не между строками
        if (band.length > 12) { out.push(...rowsByAnchors(band, inner)); continue; }
        const row = band.map(l => split(l, inner)).reduce((a, b) => a.map((x, j) => [x, b[j]].filter(Boolean).join(' ')));
        const key = row.filter(Boolean).length > 1 ? row.join('|') : '';
        if (key && key === head) continue; // шапку печатают на каждой странице
        head ||= key;
        if (first && wasOpen && out.at(-1)?.length === row.length) out.push(out.pop().map((x, j) => [x, row[j]].filter(Boolean).join(' '))); else out.push(row);
        first = false;
      }
      out.push(...lines.filter(l => l.y >= ys.at(-1)).map(l => [segments(l).map(s => s.s).join(' ')]));
      return;
    }
    let body = lines;
    if (!cuts) {
      const at = lines.findIndex((l, i) => { const k = segments(l).length, next = lines.slice(i + 1, i + 7); return k >= 3 || (k === 2 && next.length > 1 && next.filter(x => segments(x).length > 1).length >= next.length / 2); });
      if (at < 0) { out.push(...lines.map(l => segments(l).map(s => s.s))); return; }
      const h0 = segments(lines[at]), rest = [...lines.slice(at + 1), ...text.slice(n + 1).flat()];
      cuts = h0.slice(1).map((h, i) => { // граница между заголовками: где меньше всего букв
        const from = h0[i].x1, to = h.x0; let best = { x: (from + to) / 2, v: Infinity };
        for (let s = 0; s <= 40; s++) { const x = from + ((to - from) * s) / 40, v = rest.filter(l => l.chars.some(c => c.c.trim() && c.x0 < x && c.x1 > x)).length + Math.abs(s - 20) / 1000; if (v < best.v) best = { x, v }; }
        return best.x;
      });
      out.push(...lines.slice(0, at).map(l => [segments(l).map(s => s.s).join(' ')]), split(lines[at], cuts)); head = split(lines[at], cuts).join('|'); body = lines.slice(at + 1);
    }
    out.push(...rowsByAnchors(body.filter(l => split(l, cuts).join('|') !== head), cuts));
  });
  return out.filter(r => r.some(Boolean));
}
/** буфер → строки; pdfjs передаёт вызывающий (в админке – свой файл рядом, в тестах – пакет) */
export async function readPdf(pdfjs, buf) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise, { OPS, Util } = pdfjs, pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i), view = page.getViewport({ scale: 1 }).transform, lines = [];
    const items = (await page.getTextContent()).items.filter(x => x.str).map(x => { const t = Util.transform(view, x.transform), h = x.height || Math.hypot(t[2], t[3]); return { s: x.str, x: t[4], y: t[5] - h * 0.35, w: x.width, h }; });
    const { fnArray, argsArray } = await page.getOperatorList(); let m = view; const stack = [];
    fnArray.forEach((fn, k) => { const a = argsArray[k];
      if (fn === OPS.save) stack.push(m); else if (fn === OPS.restore) m = stack.pop() || view; else if (fn === OPS.transform) m = Util.transform(m, a);
      else if (fn === OPS.constructPath && a[0] !== OPS.endPath) { // endPath = невидимая рамка обрезки
        const d = a[1]?.[0]; if (!d) return;
        let cur = null, start = null; const pt = (x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]], line = to => { if (cur) lines.push([...cur, ...to]); cur = to; };
        for (let j = 0; j < d.length;) { const op = d[j++];
          if (op === 0) { cur = start = pt(d[j], d[j + 1]); j += 2; } else if (op === 1) { line(pt(d[j], d[j + 1])); j += 2; } else if (op === 2) { cur = pt(d[j + 4], d[j + 5]); j += 6; } else if (op === 3) { cur = pt(d[j + 2], d[j + 3]); j += 4; } else if (start) line(start); }
      } });
    pages.push({ items, lines });
  }
  return tableFromPages(pages);
}
