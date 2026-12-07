# Olympia Scanner

Scores the 2025 Bộ GD&ĐT multiple-choice answer sheet (Phiếu trả lời trắc nghiệm) from an iPad photo.
Everything runs in the browser; photos and results never leave the device.

- `docs/` — the web app (served by GitHub Pages). Bump `VERSION` in `docs/sw.js` on every change so iPads pick it up.
- `dap-an-test.xlsx` — sample answer key + class roster to import (sheets `DapAn`, `DanhSach`).

Self-checks:

```
python make_fixtures.py   # writes the test photos (.ppm)
node test_web.mjs         # checks the app's reader (docs/omr.js)
```

Bubble thresholds use the "largest jump" method adapted from
[OMRChecker](https://github.com/Udayraj123/OMRChecker) (MIT License,
Copyright (c) 2024-present Udayraj Deshmukh and other contributors).
