// OMR for the 2025 Bộ GD&ĐT answer sheet, in plain JS (no OpenCV).
// Template coordinates are pixels on the 1810x2560 sample scan.
// Instead of warping the whole photo, each template point is mapped into the photo
// with a homography and sampled there.

const R = 9;
// Threshold tuning from OMRChecker defaults (MIN_JUMP 25, CONFIDENT_SURPLUS 5, MIN_GAP 30 on 0-255),
// converted to our 0-1 darkness scale. UNSURE (ours): marks this close to the threshold go to the teacher.
const MIN_JUMP = 25 / 255, CONFIDENT_SURPLUS = 5 / 255, MIN_GAP = 30 / 255, UNSURE = 0.04;
const CORNERS = [[50, 76], [1755, 78], [48, 2478], [1757, 2480]]; // TL TR BL BR timing bars
const SBD_X = [1330, 1364, 1400, 1434, 1470, 1505];
const MADE_X = [1604, 1639, 1674];
const P3_X = [[184, 228, 270, 314], [446, 488, 532, 574], [706, 749, 794, 839],
  [967, 1010, 1054, 1096], [1227, 1270, 1314, 1358], [1488, 1532, 1574, 1618]];

// Pixel is "dark" when much darker than its neighbourhood (local mean via integral image),
// so a shadow or a dim corner doesn't swallow the timing bars the way one global threshold does.
function darkMask(red, w, h) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) {
    row += red[y * w + x];
    I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
  }
  const k = Math.max(8, Math.round(Math.max(w, h) / 60)), dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - k), y1 = Math.min(h, y + k + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - k), x1 = Math.min(w, x + k + 1);
      const sum = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      dark[y * w + x] = red[y * w + x] < 0.7 * sum / ((y1 - y0) * (x1 - x0)) ? 1 : 0;
    }
  }
  return dark;
}

// Dark horizontal bars (timing marks): 8-connected components of the dark mask.
function findBars(red, w, h) {
  const dark = darkMask(red, w, h), seen = new Uint8Array(w * h), stack = [], cands = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !dark[start]) continue;
    let minX = w, maxX = 0, minY = h, maxY = 0, area = 0, sx = 0, sy = 0;
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p - x) / w;
      area++; sx += x; sy += y;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, q = ny * w + nx;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && !seen[q] && dark[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (area > 30 && 1.8 * bh < bw && bw < 4 * bh && area > 0.7 * bw * bh) cands.push([sx / area, sy / area, area]);
  }
  // The ~56 timing bars share one size; keep the biggest same-size group, whatever the photo distance.
  const near = a => cands.filter(c => Math.abs(c[2] - a) < 0.35 * a).length;
  const best = cands.reduce((b, c) => (near(c[2]) > near(b) ? c[2] : b), 0);
  return cands.filter(c => Math.abs(c[2] - best) < 0.35 * best).map(([x, y]) => [x, y]);
}

// Homography mapping 4 src points to 4 dst points (8x8 Gaussian elimination).
function homography(src, dst) {
  const A = [];
  src.forEach(([x, y], i) => {
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  return ([x, y]) => {
    const d = h[6] * x + h[7] * y + 1;
    return [(h[0] * x + h[1] * y + h[2]) / d, (h[3] * x + h[4] * y + h[5]) / d];
  };
}

// img: ImageData-like {width, height, data: RGBA}
export function readSheet(img) {
  const { width: w, height: h, data } = img;
  const red = new Uint8Array(w * h);
  for (let i = 0; i < red.length; i++) red[i] = data[i * 4];

  const bars = findBars(red, w, h);
  if (bars.length < 4) throw new Error('timing marks not found');
  const by = f => bars.reduce((a, b) => (f(b) < f(a) ? b : a));
  const corners = [by(([x, y]) => x + y), by(([x, y]) => y - x), by(([x, y]) => x - y), by(([x, y]) => -x - y)];
  const toPhoto = homography(CORNERS, corners), toTpl = homography(corners, CORNERS);
  const scale = Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]) / (CORNERS[1][0] - CORNERS[0][0]);

  // Row y's from the right-edge bars, Phần I/II column x's from the bottom bars (template space).
  const tb = bars.map(toTpl);
  const rows = tb.filter(([x, y]) => x > 1700 && y > 150 && y < 2420).map(b => b[1]).sort((a, b) => a - b);
  const cols = tb.filter(([x, y]) => y > 2420 && x > 100 && x < 1700).map(b => b[0]).sort((a, b) => a - b);
  if (rows.length !== 36 || cols.length !== 16) throw new Error(`expected 36 row / 16 column marks, got ${rows.length} / ${cols.length}`);
  const [digits, p1Rows, p2Rows, p3Rows] = [rows.slice(0, 10), rows.slice(10, 20), rows.slice(20, 24), rows.slice(24)];

  // Darkness of a bubble, relative to the paper brightness around it (evens out lighting).
  const fill = pt => {
    const [px, py] = toPhoto(pt), r = R * scale, win = Math.round(20 * scale);
    const hist = new Uint32Array(256);
    let n = 0, sum = 0, cnt = 0;
    for (let y = Math.round(py) - win; y <= Math.round(py) + win; y++) {
      for (let x = Math.round(px) - win; x <= Math.round(px) + win; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const v = red[y * w + x];
        hist[v]++; n++;
        if ((x - px) ** 2 + (y - py) ** 2 <= r * r) { sum += v; cnt++; }
      }
    }
    let paper = 255;
    for (let v = 255, acc = 0; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.05) { paper = v; break; } }
    return Math.max(0, 1 - sum / cnt / Math.max(paper, 1));
  };

  // Bubbles are read twice: pass 1 collects every fill to set this sheet's thresholds, pass 2 decides.
  const decode = pick => {
    const num = xs => xs.map(x => pick(digits.map(y => [x, y]), '0123456789') || '_').join('');
    const p1 = [];
    for (let b = 0; b < 4; b++) for (const y of p1Rows) p1.push(pick([0, 1, 2, 3].map(k => [cols[b * 4 + k], y]), 'ABCD'));
    const p2 = [];
    for (let q = 0; q < 8; q++) p2.push(p2Rows.map(y => pick([[cols[q * 2], y], [cols[q * 2 + 1], y]], 'DS') || '_').join(''));
    const p3 = P3_X.map(xs => xs.map((x, c) => {
      let cells = p3Rows.slice(2).map(y => [x, y]), labels = [...'0123456789'];
      if (c === 0) { cells = [[x, p3Rows[0]], ...cells]; labels = ['-', ...labels]; }
      if (c === 1 || c === 2) { cells = [[x, p3Rows[1]], ...cells]; labels = [',', ...labels]; }
      return pick(cells, labels);
    }).join(''));
    return { sbd: num(SBD_X), made: num(MADE_X), p1, p2, p3 };
  };

  // Thresholds: OMRChecker's "largest jump" method (see jumpThreshold), first over every bubble
  // on the sheet (global), then per question (local) when the question has a confident jump.
  const all = [];
  decode(cells => { all.push(...cells.map(fill)); return ''; });
  const globalThr = jumpThreshold(all, true);

  const marks = [];
  const res = decode((cells, labels) => {
    const f = cells.map(fill);
    let thr = globalThr;
    if (f.length < 3) { if (Math.max(...f) - Math.min(...f) >= MIN_GAP) thr = (f[0] + f[1]) / 2; }
    else { const [local, jump] = jumpThreshold(f, false); if (jump >= MIN_JUMP + CONFIDENT_SURPLUS) thr = local; }
    const state = v => (Math.abs(v - thr) < UNSURE ? 'unclear' : v > thr ? 'on' : null);
    f.forEach((v, i) => marks.push({ at: toPhoto(cells[i]), fill: v, state: state(v) }));
    const on = f.flatMap((v, i) => (state(v) === 'on' ? [i] : []));
    if (f.some(v => state(v) === 'unclear') || on.length > 1) return '?';
    return on.length ? labels[on[0]] : '';
  });
  res.flags = [...res.p1.map((a, i) => [`I.${i + 1}`, a]), ...res.p2.map((a, i) => [`II.${i + 1}`, a]), ...res.p3.map((a, i) => [`III.${i + 1}`, a])]
    .filter(([, a]) => a.includes('?')).map(([q]) => q);
  return { res, marks };
}

// Threshold at the largest jump between sorted darkness values (jump measured across one
// neighbour, as in OMRChecker get_global_threshold / get_local_threshold).
// Adapted from OMRChecker, MIT License, Copyright (c) 2024-present Udayraj Deshmukh and other
// contributors, https://github.com/Udayraj123/OMRChecker
// Returns the threshold for global use, [threshold, jump] for local use. No jump > MIN_JUMP = no marks.
function jumpThreshold(vals, global) {
  const v = [...vals].sort((a, b) => a - b);
  let max = MIN_JUMP, thr = Infinity;
  for (let i = 1; i < v.length - 1; i++) {
    const jump = v[i + 1] - v[i - 1];
    if (jump > max) { max = jump; thr = v[i - 1] + jump / 2; }
  }
  return global ? thr : [thr, max];
}

// "-0,5", "-0.5", ",5" -> number; anything else (blank, '?', "1,2,3") -> NaN
const toNum = s => (/^-?\d*[.,]?\d+$/.test(s) ? Number(s.replace(',', '.')) : NaN);

// key: {p1: "ABCD...", p2: ["DDSS", ...], p3: ["-0,5", ...], pts: {p1, p3}}; list lengths = questions used.
export function score(res, key) {
  const pts = key.pts || {};
  // '_' (or blank) in a key = question not used: never scores, even if the student left it blank too
  const s1 = [...(key.p1 || '')].filter((k, i) => 'ABCD'.includes(k) && res.p1[i] === k).length * (pts.p1 ?? 0.25);
  const partial = { 1: 0.1, 2: 0.25, 3: 0.5, 4: 1 }; // Bộ GD&ĐT 2025 partial credit for Phần II
  const s2 = (key.p2 || []).reduce((t, k, i) => t + (partial[[...k].filter((c, j) => 'DS'.includes(c) && res.p2[i]?.[j] === c).length] || 0), 0);
  const s3 = (key.p3 || []).filter((k, i) => toNum(res.p3[i]) === toNum(k) && !isNaN(toNum(k))).length * (pts.p3 ?? 0.25);
  const r = x => Math.round(x * 100) / 100;
  return { p1: r(s1), p2: r(s2), p3: r(s3), total: r(s1 + s2 + s3) };
}
