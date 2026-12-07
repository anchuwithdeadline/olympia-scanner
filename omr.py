"""OMR prototype for the 2025 Bộ GD&ĐT answer sheet (Phiếu trả lời trắc nghiệm).

Usage:
    python omr.py sheet.jpg [key.json]       -> prints JSON, writes sheet_checked.jpg

Pipeline: find the 4 corner timing bars -> warp to template size -> re-detect
timing bars for row/column positions -> measure pencil darkness in the red
channel (the sheet's red ink is near-white there) -> decode -> score.
"""
import json
import sys

import cv2
import numpy as np

W, H = 1810, 2560  # template size = sample scan
R = 9              # sampling radius in px (bubble radius ~14)
FILLED, UNCLEAR = 0.25, 0.18  # ponytail: fixed thresholds, calibrate on real iPad photos

SBD_X = [1330, 1364, 1400, 1434, 1470, 1505]
MADE_X = [1604, 1639, 1674]
P3_X = [[184, 228, 270, 314], [446, 488, 532, 574], [706, 749, 794, 839],
        [967, 1010, 1054, 1096], [1227, 1270, 1314, 1358], [1488, 1532, 1574, 1618]]


def find_bars(img):
    """Dark horizontal bars (timing marks) as (cx, cy) centers."""
    r = img[..., 2]
    _, b = cv2.threshold(r, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    n, _, st, cen = cv2.connectedComponentsWithStats(b)
    scale = img.shape[1] / W
    bars = []
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if a > 150 * scale ** 2 and 1.8 * h < w < 4 * h and a > 0.7 * w * h:
            bars.append(tuple(cen[i]))
    return np.array(bars, dtype=np.float32)


def warp(img):
    bars = find_bars(img)
    if len(bars) < 4:
        raise ValueError("timing marks not found")
    s, d = bars.sum(1), bars[:, 0] - bars[:, 1]
    src = np.float32([bars[s.argmin()], bars[d.argmax()], bars[d.argmin()], bars[s.argmax()]])
    dst = np.float32([[50, 76], [1755, 78], [48, 2478], [1757, 2480]])  # TL TR BL BR on template
    return cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (W, H),
                               borderValue=(255, 255, 255))


def grid(sheet):
    """Row y's from the right-edge bars, Phần I/II column x's from the bottom bars."""
    bars = find_bars(sheet)
    rows = sorted(y for x, y in bars if x > 1700 and 150 < y < 2420)
    cols = sorted(x for x, y in bars if y > 2420 and 100 < x < 1700)
    if len(rows) != 36 or len(cols) != 16:
        raise ValueError(f"expected 36 row / 16 column marks, got {len(rows)} / {len(cols)}")
    return rows[:10], rows[10:20], rows[20:24], rows[24:], cols


def flatten(red):
    """Remove uneven lighting: divide by the paper brightness around each pixel."""
    paper = cv2.dilate(red, np.ones((41, 41), np.uint8))  # max filter wipes out marks
    paper = cv2.GaussianBlur(paper, (0, 0), 15)
    return np.clip(red.astype(np.float32) / np.maximum(paper, 1) * 255, 0, 255)


def fill(red, x, y):
    x, y = int(round(x)), int(round(y))
    patch = red[y - R:y + R + 1, x - R:x + R + 1].astype(np.float32)
    mask = np.hypot(*np.mgrid[-R:R + 1, -R:R + 1]) <= R
    return 1 - patch[mask].mean() / 255


def pick(red, cells, labels, marks):
    """cells: [(x, y)], labels: same length. Returns label, '' (blank) or '?' (flag)."""
    f = [fill(red, x, y) for x, y in cells]
    on = [i for i, v in enumerate(f) if v > FILLED]
    for i, v in enumerate(f):
        marks.append((cells[i], 'on' if v > FILLED else 'unclear' if v > UNCLEAR else None))
    if len(on) == 1 and not any(UNCLEAR < v <= FILLED for v in f):
        return labels[on[0]]
    return '' if not on and max(f) <= UNCLEAR else '?'


def read_sheet(img):
    sheet = warp(img)
    digits, p1_rows, p2_rows, p3_rows, cols = grid(sheet)
    red, marks = flatten(sheet[..., 2]), []
    num = lambda xs: ''.join(pick(red, [(x, y) for y in digits], '0123456789', marks) or '_' for x in xs)

    p1 = []
    for block in range(4):
        for y in p1_rows:
            p1.append(pick(red, [(cols[block * 4 + k], y) for k in range(4)], 'ABCD', marks))

    p2 = []
    for q in range(8):
        dx, sx = cols[q * 2], cols[q * 2 + 1]
        p2.append(''.join(pick(red, [(dx, y), (sx, y)], 'DS', marks) or '_' for y in p2_rows))

    p3 = []
    for xs in P3_X:
        s = ''
        for c, x in enumerate(xs):
            cells, labels = [(x, y) for y in p3_rows[2:]], list('0123456789')
            if c == 0:
                cells, labels = [(x, p3_rows[0])] + cells, ['-'] + labels
            if c in (1, 2):
                cells, labels = [(x, p3_rows[1])] + cells, [','] + labels
            s += pick(red, cells, labels, marks)
        p3.append(s)

    result = {'sbd': num(SBD_X), 'made': num(MADE_X), 'p1': p1, 'p2': p2, 'p3': p3}
    return result, sheet, marks


def score(res, key):
    """key: {"p1": "ABCD...", "p2": ["DDSS", ...], "p3": ["-0,5", ...],
             "pts": {"p1": 0.25, "p3": 0.25}}  -- length of each list = questions used."""
    pts = key.get('pts', {})
    total = sum(pts.get('p1', 0.25) for a, k in zip(res['p1'], key.get('p1', '')) if a == k)
    p2_scale = {1: 0.1, 2: 0.25, 3: 0.5, 4: 1.0}  # Bộ GD&ĐT 2025 partial credit
    for a, k in zip(res['p2'], key.get('p2', [])):
        total += p2_scale.get(sum(x == y for x, y in zip(a, k)), 0)
    total += sum(pts.get('p3', 0.25) for a, k in zip(res['p3'], key.get('p3', [])) if a == k)
    return round(total, 2)


def draw(sheet, marks):
    out = sheet.copy()
    for (x, y), m in marks:
        if m:
            cv2.circle(out, (int(x), int(y)), 16, (0, 180, 0) if m == 'on' else (0, 0, 255), 3)
    return out


if __name__ == '__main__':
    path = sys.argv[1]
    res, sheet, marks = read_sheet(cv2.imread(path))
    if len(sys.argv) > 2:
        keys = json.load(open(sys.argv[2], encoding='utf-8'))
        key = keys.get(res['made'])
        res['score'] = score(res, key) if key else f"no key for mã đề {res['made']}"
    res['flags'] = [q for q, a in [(f'p1.{i+1}', v) for i, v in enumerate(res['p1'])] +
                    [(f'p2.{i+1}', v) for i, v in enumerate(res['p2'])] +
                    [(f'p3.{i+1}', v) for i, v in enumerate(res['p3'])] if '?' in a]
    cv2.imwrite(path.rsplit('.', 1)[0] + '_checked.jpg', draw(sheet, marks))
    print(json.dumps(res, ensure_ascii=False))
