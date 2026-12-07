// OMR for the 2025 Bộ GD&ĐT answer sheet (Phiếu trả lời trắc nghiệm), in plain JS (no OpenCV).
// Two printings are supported, told apart by their anchor marks:
//  - OFFICIAL: the Bộ's form in Công văn 1239/BGDĐT-QLCL, Phụ lục VI (SBD 8 digits, mã đề 4 digits,
//    solid squares in the corners and at the start of each Phần). Coordinates: pixels on the 1430x2042
//    image of that form (official-blank.jpg).
//  - BARS: the older printing with timing bars on the right edge and bottom (SBD 6, mã đề 3).
//    Coordinates: pixels on the 1810x2560 sample scan (sample.jpg).
// Each template point is mapped into the photo with a homography and sampled there.

// Threshold tuning from OMRChecker defaults (MIN_JUMP 25, CONFIDENT_SURPLUS 5, MIN_GAP 30 on 0-255),
// converted to our 0-1 darkness scale. UNSURE (ours): marks this close to the threshold go to the teacher.
const MIN_JUMP = 25 / 255, CONFIDENT_SURPLUS = 5 / 255, MIN_GAP = 30 / 255, UNSURE = 0.04;

const OFFICIAL = {
  R: 7, WIN: 15, // sampling radius and paper window, template px (bubble radius ~11)
  // anchor squares, top to bottom: corners, start of Phần I, II, III, bottom corners
  anchors: [[[45.5, 37.5], [1391.5, 36.5]], [[47.5, 662.5], [1391.5, 662.5]], [[47.5, 1108.5], [1391.5, 1108.5]],
    [[45.5, 1393.5], [1391.5, 1393.5]], [[45.5, 1980.5], [1391.5, 1980]]],
  sbdX: [1001.4, 1029.1, 1056.4, 1084.6, 1112.2, 1139.8, 1168.0, 1195.1],
  madeX: [1251.0, 1278.1, 1305.9, 1334.1],
  digits: [233.4, 273.8, 313.1, 353.2, 393.6, 433.9, 474.4, 514.6, 554.5, 594.4],
  cols: [154.5, 211.8, 269.5, 326.4, 477.6, 535.5, 592.5, 649.5, 801.0, 858.5, 915.5, 972.4, 1123.9, 1181.5, 1238.8, 1295.5],
  p1Rows: [749.5, 783.5, 817.8, 852.5, 886.6, 921.4, 955.5, 989.9, 1024.6, 1058.5],
  p2Rows: [1232.7, 1267.9, 1302.1, 1336.8],
  p3Rows: [1492.5, 1530.8, 1569.4, 1607.5, 1645.7, 1684.5, 1722.5, 1760.6, 1799.5, 1837.5, 1875.6, 1914.4],
  p3X: [[147.4, 181.5, 215.9, 250.5], [353.5, 387.5, 422.5, 456.5], [559.6, 594.3, 628.5, 662.9],
    [766.1, 800.5, 834.5, 869.0], [972.4, 1006.5, 1040.7, 1075.5], [1178.5, 1212.6, 1247.4, 1281.5]],
};
const BARS = {
  R: 9, WIN: 20, // bubble radius ~14
  corners: [[50, 76], [1755, 78], [48, 2478], [1757, 2480]], // TL TR BL BR timing bars
  sbdX: [1330, 1364, 1400, 1434, 1470, 1505],
  madeX: [1604, 1639, 1674],
  p3X: [[184, 228, 270, 314], [446, 488, 532, 574], [706, 749, 794, 839],
    [967, 1010, 1054, 1096], [1227, 1270, 1314, 1358], [1488, 1532, 1574, 1618]],
  // digits, cols and p1/p2/p3 rows come from the timing bars found in the photo
};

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

// Dark blobs (8-connected components of the dark mask): [cx, cy, area, width, height].
function findBlobs(red, w, h) {
  const dark = darkMask(red, w, h), seen = new Uint8Array(w * h), stack = [], blobs = [];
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
    if (area > 30) blobs.push([sx / area, sy / area, area, maxX - minX + 1, maxY - minY + 1]);
  }
  return blobs;
}

// Anchor marks of one kind share a size: keep the biggest same-size group, whatever the photo distance.
function sameSize(cands) {
  const near = a => cands.filter(c => Math.abs(c[2] - a) < 0.35 * a).length;
  const best = cands.reduce((b, c) => (near(c[2]) > near(b) ? c[2] : b), 0);
  return cands.filter(c => Math.abs(c[2] - best) < 0.35 * best).map(([x, y]) => [x, y]);
}
const bars = blobs => sameSize(blobs.filter(([, , a, bw, bh]) => 1.8 * bh < bw && bw < 4 * bh && a > 0.7 * bw * bh));
// filled squares; a filled bubble covers only ~78% of its box, a square ~100%
const squares = blobs => sameSize(blobs.filter(([, , a, bw, bh]) => bw < 1.35 * bh && bh < 1.35 * bw && a > 0.86 * bw * bh));

// TL, TR, BL, BR = the extreme points of a set of marks
const cornersOf = pts => {
  const by = f => pts.reduce((a, b) => (f(b) < f(a) ? b : a));
  return [by(([x, y]) => x + y), by(([x, y]) => y - x), by(([x, y]) => x - y), by(([x, y]) => -x - y)];
};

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

// Official form: corner squares give one homography; each band between two rows of anchor squares
// (top, Phần I, II, III, bottom) gets its own, which absorbs paper curl. Null if it isn't this form.
function officialLayout(sq) {
  if (sq.length < 8) return null;
  const T = OFFICIAL, A = T.anchors, tplCorners = [A[0][0], A[0][1], A[4][0], A[4][1]];
  const photoCorners = cornersOf(sq), toTpl = homography(photoCorners, tplCorners);
  const found = A.map(row => row.map(t => {
    const hit = sq.find(p => { const [x, y] = toTpl(p); return Math.hypot(x - t[0], y - t[1]) < 40; });
    return hit || null;
  }));
  if (found.flat().filter(Boolean).length < 8) return null;
  const whole = homography(tplCorners, photoCorners);
  const bands = A.slice(0, -1).map((row, i) => {
    const quad = [...found[i], ...found[i + 1]];
    return { y: A[i + 1][0][1], H: quad.every(Boolean) ? homography([...row, ...A[i + 1]], quad) : whole };
  });
  const toPhoto = pt => bands.find(b => pt[1] <= b.y + 1 || b === bands.at(-1)).H(pt);
  const scale = Math.hypot(photoCorners[1][0] - photoCorners[0][0], photoCorners[1][1] - photoCorners[0][1]) / (tplCorners[1][0] - tplCorners[0][0]);
  return { ...T, toPhoto, scale };
}

// Older printing: corner bars give the homography; the right-edge and bottom timing bars give rows and columns.
function barsLayout(found) {
  if (found.length < 4) throw new Error('timing marks not found');
  const T = BARS, corners = cornersOf(found);
  const toPhoto = homography(T.corners, corners), toTpl = homography(corners, T.corners);
  const scale = Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]) / (T.corners[1][0] - T.corners[0][0]);
  const tb = found.map(toTpl);
  const rows = tb.filter(([x, y]) => x > 1700 && y > 150 && y < 2420).map(b => b[1]).sort((a, b) => a - b);
  const cols = tb.filter(([x, y]) => y > 2420 && x > 100 && x < 1700).map(b => b[0]).sort((a, b) => a - b);
  if (rows.length !== 36 || cols.length !== 16) throw new Error(`expected 36 row / 16 column marks, got ${rows.length} / ${cols.length}`);
  return { ...T, toPhoto, scale, cols, digits: rows.slice(0, 10), p1Rows: rows.slice(10, 20), p2Rows: rows.slice(20, 24), p3Rows: rows.slice(24) };
}

// img: ImageData-like {width, height, data: RGBA}
export function readSheet(img) {
  const { width: w, height: h, data } = img;
  const red = new Uint8Array(w * h);
  for (let i = 0; i < red.length; i++) red[i] = data[i * 4];

  const blobs = findBlobs(red, w, h);
  const L = officialLayout(squares(blobs)) || barsLayout(bars(blobs));
  const { toPhoto, scale, R, WIN, digits, cols, p1Rows, p2Rows, p3Rows } = L;

  // Darkness of a bubble, relative to the paper brightness around it (evens out lighting).
  const fill = pt => {
    const [px, py] = toPhoto(pt), r = R * scale, win = Math.round(WIN * scale);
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
    const p3 = L.p3X.map(xs => xs.map((x, c) => {
      let cells = p3Rows.slice(2).map(y => [x, y]), labels = [...'0123456789'];
      if (c === 0) { cells = [[x, p3Rows[0]], ...cells]; labels = ['-', ...labels]; }
      if (c === 1 || c === 2) { cells = [[x, p3Rows[1]], ...cells]; labels = [',', ...labels]; }
      return pick(cells, labels);
    }).join(''));
    return { sbd: num(L.sbdX), made: num(L.madeX), p1, p2, p3 };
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
