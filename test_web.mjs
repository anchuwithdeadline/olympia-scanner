// Self-check for docs/omr.js. Run `python make_fixtures.py` first (writes the .ppm test photos), then `node test_web.mjs`.
import { readFileSync } from 'node:fs';
import { deepStrictEqual, strictEqual } from 'node:assert';
import { readSheet, score } from './docs/omr.js';

function ppm(path) { // binary P6 -> {width, height, data: RGBA}
  const buf = readFileSync(path);
  const [, w, h] = buf.toString('latin1', 0, 40).match(/^P6\s+(\d+)\s+(\d+)\s+255\s/);
  const off = buf.toString('latin1', 0, 40).match(/^P6\s+\d+\s+\d+\s+255\s/)[0].length;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([buf[off + i * 3], buf[off + i * 3 + 1], buf[off + i * 3 + 2], 255], i * 4);
  return { width: +w, height: +h, data };
}

const expected = {
  sbd: '102001', made: '001',
  p1: [...'ABCDABCDABCD', ...Array(28).fill('')],
  p2: ['DDSS', 'SSDD', 'DDSS', 'SSDD', '____', '____', '____', '____'],
  p3: ['-0,5', '0,21', '10', '12,2', '1234', '-123'],
  flags: [],
};
for (const f of ['sample.ppm', 'photo.ppm', 'far.ppm', 'dim.ppm']) {
  const t = Date.now();
  deepStrictEqual(readSheet(ppm(f)).res, expected);
  console.log(f, 'ok', Date.now() - t, 'ms');
}
const key = { p1: 'ABCDABCDABCDABCDAB', p2: ['DDSS', 'SSDD', 'DDSD', 'SSSS'], p3: ['-0.5', '0,21', '10', '12,2', '1234', '-12,3'] };
deepStrictEqual(score(expected, key), { p1: 3, p2: 2.75, p3: 1.25, total: 7 });
strictEqual(score({ ...expected, p3: ['', '?', '', '', '', ''] }, { p3: ['0', '0'] }).p3, 0); // blank is not 0
console.log('score ok');
{
  const { res } = readSheet(ppm('hard.ppm'));
  deepStrictEqual([res.p1[12], res.p1[13], res.p1[14]], ['?', 'D', 'B']); // double mark -> teacher; erased mark ignored; lone light mark counts
  deepStrictEqual(res.p1.slice(0, 12), expected.p1.slice(0, 12));
  console.log('hard.ppm ok', res.flags.join(','));
}
// unused questions in a key ('_' / '____' / '') never score, even when the student left them blank
deepStrictEqual(score(expected, { p1: 'ABCDABCDABCD_', p2: ['DDSS', '____', '____', '____', '____'], p3: ['-0,5', ''] }),
  { p1: 3, p2: 1, p3: 0.25, total: 4.25 });
console.log('unused questions ok');
// official Bộ form (Công văn 1239): 8-digit SBD, 4-digit mã đề, square anchors
const official = {
  sbd: '01234567', made: '0101',
  p1: [...'ABCD'.repeat(10)].slice(0, 39).concat(['']),
  p2: ['DSDS', 'SSDD', 'DDDD', 'SSSS', 'DSSD', 'SDDS', 'DDSS', 'SDSD'],
  p3: ['-1,5', '0,25', '100', '-12', '3,14', '2025'],
  flags: [],
};
for (const f of ['official.ppm', 'official-photo.ppm']) {
  const t = Date.now();
  deepStrictEqual(readSheet(ppm(f)).res, official);
  console.log(f, 'ok', Date.now() - t, 'ms');
}
