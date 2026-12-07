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

## Security

**Testing phase:** the PIN lock is off (`PIN_LOCK = false` in `docs/app.js`) and data is stored
unencrypted on the device. Turn it on after the move to Cloudflare; the first PIN setup encrypts existing data.
What follows describes the app with the PIN on.

- Answer keys, class lists and results are stored only on the device, encrypted with AES-GCM under a key
  derived from the teacher's PIN (PBKDF2-SHA-256, 600k iterations). The app locks after 10 minutes idle;
  "Xóa toàn bộ dữ liệu" wipes everything. The PIN stops casual access to an unlocked iPad; it is not
  protection against someone who copies the browser storage and brute-forces a short PIN, so also use an
  iPad passcode and load answer keys only after the exam.
- A Content-Security-Policy allows only this site's own files and blocks sending data anywhere.
- Hosting: on `<user>.github.io` every Pages site of the account shares one browser origin (and storage).
  Keep this the only Pages site on the account, or serve it from its own domain.
- The GitHub account can change the code every device runs: keep two-factor authentication on.
- Exported Excel files contain names and scores: send them only to the people responsible.
