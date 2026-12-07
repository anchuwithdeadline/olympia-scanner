"""Self-check: python test_omr.py  (sample.jpg + a simulated tilted, shaded photo of it)."""
import json

import cv2
import numpy as np

import omr

EXPECTED = {'sbd': '102001', 'made': '001',
            'p1': list('ABCDABCDABCD') + [''] * 28,
            'p2': ['DDSS', 'SSDD', 'DDSS', 'SSDD'] + ['____'] * 4,
            'p3': ['-0,5', '0,21', '10', '12,2', '1234', '-123']}

img = cv2.imread('sample.jpg')
h, w = img.shape[:2]
# fake iPad photo: perspective tilt onto a gray desk, uneven light, smaller resolution
src = np.float32([[0, 0], [w, 0], [0, h], [w, h]])
dst = np.float32([[120, 90], [w + 40, 160], [60, h + 120], [w + 140, h + 60]])
photo = cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (w + 260, h + 260),
                            borderValue=(150, 150, 150))
photo = (photo * np.linspace(0.75, 1.0, photo.shape[1])[None, :, None]).astype(np.uint8)
photo = cv2.resize(photo, None, fx=0.7, fy=0.7)

for name, im in [('scan', img), ('photo', photo)]:
    res, _, _ = omr.read_sheet(im)
    assert res == EXPECTED, (name, res)
    print(name, 'ok')

key = json.load(open('key.json', encoding='utf-8'))['001']
# p1: 12/18 right = 3.0; p2: 4,4,3,2 of 4 right = 1+1+0.5+0.25; p3: 5/6 right = 1.25
assert omr.score(EXPECTED, key) == 3.0 + 1 + 1 + 0.5 + 0.25 + 1.25, omr.score(EXPECTED, key)
print('score ok')

# fixtures for the JS port (test_web.mjs)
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
