# Olympia Scanner

Scores the 2025 Bộ GD&ĐT multiple-choice answer sheet (Phiếu trả lời trắc nghiệm) from an iPad photo.
Everything runs in the browser; photos and results never leave the device.

Supported sheets:
- **Official form** from Công văn 1239/BGDĐT-QLCL (24/3/2025), Phụ lục VI: SBD 8 digits, mã đề 4 digits,
  black squares in the corners and at the start of each Phần. `official-blank.jpg` is the form image from
  that document; print it to test (real exams use offset-printed sheets).
- **Older printing** with timing bars on the right edge and bottom: SBD 6 digits, mã đề 3 digits (`sample.jpg`).

- `docs/` — the web app (served by GitHub Pages). Bump `VERSION` in `docs/sw.js` on every change so iPads pick it up.
- `dap-an-test.xlsx` — sample answer keys (001, 002 for the older sheet; 0101 for the official form) + class roster.

Self-checks:

```
python make_fixtures.py   # writes the test photos (.ppm)
node test_web.mjs         # checks the app's reader (docs/omr.js)
```

Bubble thresholds use the "largest jump" method adapted from
[OMRChecker](https://github.com/Udayraj123/OMRChecker) (MIT License,
Copyright (c) 2024-present Udayraj Deshmukh and other contributors).
