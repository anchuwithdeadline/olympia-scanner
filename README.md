# Olympia Scanner

Scores the 2025 Bộ GD&ĐT multiple-choice answer sheet (Phiếu trả lời trắc nghiệm) from an iPad photo.
Everything runs in the browser; photos and results never leave the device.

- `docs/` — the web app (served by GitHub Pages). Bump `VERSION` in `docs/sw.js` on every change so iPads pick it up.
- `omr.py` — Python prototype of the same pipeline.
- `dap-an-test.xlsx` — sample answer key + class roster to import (sheets `DapAn`, `DanhSach`).

Self-checks:

```
python test_omr.py   # Python prototype; also writes the .ppm fixtures
node test_web.mjs    # JS port used by the app
```

Bubble thresholds use the "largest jump" method adapted from
[OMRChecker](https://github.com/Udayraj123/OMRChecker) (MIT License,
Copyright (c) 2024-present Udayraj Deshmukh and other contributors).
