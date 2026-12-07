"""Writes the test photos for test_web.mjs: python make_fixtures.py, then node test_web.mjs."""
import cv2
import numpy as np

img = cv2.imread('sample.jpg')
h, w = img.shape[:2]
# fake iPad photo: perspective tilt onto a gray desk, uneven light, smaller resolution
src = np.float32([[0, 0], [w, 0], [0, h], [w, h]])
dst = np.float32([[120, 90], [w + 40, 160], [60, h + 120], [w + 140, h + 60]])
photo = cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (w + 260, h + 260),
                            borderValue=(150, 150, 150))
photo = (photo * np.linspace(0.75, 1.0, photo.shape[1])[None, :, None]).astype(np.uint8)
photo = cv2.resize(photo, None, fx=0.7, fy=0.7)

cv2.imwrite('sample.ppm', img)
cv2.imwrite('photo.ppm', photo)
# sheet filling only 45% of an iPad-sized frame (taken from far away)
far = np.full((4032, 3024, 3), 90, np.uint8)
fw = int(3024 * 0.45); fh = int(fw * h / w)
far[(4032 - fh) // 2:(4032 - fh) // 2 + fh, (3024 - fw) // 2:(3024 - fw) // 2 + fw] = cv2.resize(img, (fw, fh), interpolation=cv2.INTER_AREA)
cv2.imwrite('far.ppm', cv2.resize(far, None, fx=2600 / 4032, fy=2600 / 4032, interpolation=cv2.INTER_AREA))
# washed-out photo (like shooting a screen): low contrast, strong dark corner, color cast
yy, xx = np.mgrid[0:h, 0:w]
light = 0.45 + 0.55 * np.clip((xx / w + yy / h) / 1.4, 0, 1)
dim = (img * 0.6 + 70) * light[..., None] * np.array([1.0, 0.85, 1.1])
cv2.imwrite('dim.ppm', np.clip(dim, 0, 255).astype(np.uint8))
# hard cases: question 13 double-marked (A+B); 14 erased C (faint) + new D; 15 only a faint B
hard = img.copy()
for x in (603, 675):
    cv2.circle(hard, (x, 1018), 12, (110, 110, 110), -1)
cv2.circle(hard, (748, 1061), 12, (200, 200, 200), -1)
cv2.circle(hard, (822, 1061), 12, (110, 110, 110), -1)
cv2.circle(hard, (675, 1104), 12, (200, 200, 200), -1)
cv2.imwrite('hard.ppm', hard)

# ---- official Bộ form (Công văn 1239, Phụ lục VI): fill a blank copy with known answers
O_SBD_X = [1001.4, 1029.1, 1056.4, 1084.6, 1112.2, 1139.8, 1168.0, 1195.1]
O_MADE_X = [1251.0, 1278.1, 1305.9, 1334.1]
O_DIGITS = [233.4, 273.8, 313.1, 353.2, 393.6, 433.9, 474.4, 514.6, 554.5, 594.4]
O_COLS = [154.5, 211.8, 269.5, 326.4, 477.6, 535.5, 592.5, 649.5, 801.0, 858.5, 915.5, 972.4, 1123.9, 1181.5, 1238.8, 1295.5]
O_P1 = [749.5, 783.5, 817.8, 852.5, 886.6, 921.4, 955.5, 989.9, 1024.6, 1058.5]
O_P2 = [1232.7, 1267.9, 1302.1, 1336.8]
O_P3 = [1492.5, 1530.8, 1569.4, 1607.5, 1645.7, 1684.5, 1722.5, 1760.6, 1799.5, 1837.5, 1875.6, 1914.4]
O_P3X = [[147.4, 181.5, 215.9, 250.5], [353.5, 387.5, 422.5, 456.5], [559.6, 594.3, 628.5, 662.9],
         [766.1, 800.5, 834.5, 869.0], [972.4, 1006.5, 1040.7, 1075.5], [1178.5, 1212.6, 1247.4, 1281.5]]
# expected answers, mirrored in test_web.mjs
SBD, MADE = '01234567', '0101'
P1 = list('ABCD' * 10)[:39] + ['']
P2 = ['DSDS', 'SSDD', 'DDDD', 'SSSS', 'DSSD', 'SDDS', 'DDSS', 'SDSD']
P3 = ['-1,5', '0,25', '100', '-12', '3,14', '2025']

off = cv2.imread('official-blank.jpg')
dot = lambda x, y: cv2.circle(off, (round(x), round(y)), 10, (85, 85, 85), -1, cv2.LINE_AA)
for xs, val in ((O_SBD_X, SBD), (O_MADE_X, MADE)):
    for x, d in zip(xs, val):
        dot(x, O_DIGITS[int(d)])
for q, a in enumerate(P1):
    if a:
        dot(O_COLS[q // 10 * 4 + 'ABCD'.index(a)], O_P1[q % 10])
for q, a in enumerate(P2):
    for i, c in enumerate(a):
        dot(O_COLS[q * 2 + (c == 'S')], O_P2[i])
for q, a in enumerate(P3):
    for c, ch in enumerate(a):
        row = 0 if ch == '-' else 1 if ch == ',' else 2 + int(ch)
        dot(O_P3X[q][c], O_P3[row])
cv2.imwrite('official.ppm', off)
oh, ow = off.shape[:2]
src = np.float32([[0, 0], [ow, 0], [0, oh], [ow, oh]])
dst = np.float32([[150, 80], [ow + 230, 190], [90, oh + 260], [ow + 330, oh + 150]])
ophoto = cv2.warpPerspective(cv2.resize(off, None, fx=1.4, fy=1.4), cv2.getPerspectiveTransform(src * 1.4, dst * 1.4 / 1.4 * 1.0 + 0),
                             (int(ow * 1.4) + 420, int(oh * 1.4) + 420), borderValue=(120, 120, 120))
yy, xx = np.mgrid[0:ophoto.shape[0], 0:ophoto.shape[1]]
light = 0.5 + 0.5 * np.clip((xx / ophoto.shape[1] + yy / ophoto.shape[0]) / 1.4, 0, 1)
cv2.imwrite('official-photo.ppm', np.clip((ophoto * 0.7 + 50) * light[..., None], 0, 255).astype(np.uint8))
