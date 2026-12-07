import { readSheet, score } from './omr.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// keys: {made: key}, roster: {sbd: {name, lop}}, results: raw answers only. Names and scores are
// looked up at display/export time, so importing a corrected key re-scores every sheet.
// Stored encrypted (AES-GCM, key from the PIN via PBKDF2) under "omr-enc"; only held in memory while unlocked.
let state = null, aesKey = null, salt = null;
const VAULT = 'omr-enc', LEGACY = 'omr', ITER = 600000, IDLE_MS = 10 * 60 * 1000;
// Testing phase: no PIN, data stored unencrypted under LEGACY. Turn on after the move to Cloudflare
// (school account); the first PIN setup then encrypts the LEGACY data automatically.
const PIN_LOCK = false;
const b64 = bytes => { let s = ''; for (const c of new Uint8Array(bytes)) s += String.fromCharCode(c); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function deriveKey(pin, saltBytes) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: saltBytes, iterations: ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
let saving = Promise.resolve();
const save = () => { // writes are chained so an older state never lands after a newer one
  if (!PIN_LOCK) return localStorage.setItem(LEGACY, JSON.stringify(state));
  const plain = new TextEncoder().encode(JSON.stringify(state)), iv = crypto.getRandomValues(new Uint8Array(12));
  saving = saving.then(async () => {
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plain);
    localStorage.setItem(VAULT, JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), data: b64(data) }));
  }).catch(err => msg(`Không lưu được dữ liệu: ${err.message}`, true));
};

const P3_COLS = ['III.1', 'III.2', 'III.3', 'III.4', 'III.5', 'III.6'];
const cell = v => String(v ?? '').trim();
// SBD / mã đề match with or without leading zeros (Excel often drops them): "0101" = "101"
const findKey = (obj, code) => (code in obj ? code : Object.keys(obj).find(k => /^\d+$/.test(code) && Number(k) === Number(code)));

// One answer key from text fields (Excel row, manual form or a scanned key sheet).
// '_' marks a question that is not used. Throws a readable message on bad input.
function makeKey({ made, p1, p2, p3, pt1, pt3 }) {
  made = cell(made);
  if (!/^\d{1,4}$/.test(made)) throw new Error(`Mã đề "${made}" không hợp lệ.`);
  p1 = cell(p1).toUpperCase().replace(/\s/g, '');
  if (/[^ABCD_]/.test(p1) || p1.length > 40) throw new Error(`Mã đề ${made}: Phần I chỉ gồm A, B, C, D hoặc _ (tối đa 40 câu).`);
  p2 = cell(p2).toUpperCase().replace(/Đ/g, 'D').split(/[\s,;]+/).filter(Boolean);
  if (p2.length > 8 || p2.some(k => !/^[DS_]{4}$/.test(k))) throw new Error(`Mã đề ${made}: Phần II gồm tối đa 8 câu, mỗi câu 4 ký tự D/S, ví dụ DDSS.`);
  p3 = p3.map(cell);
  while (p3.length && !p3.at(-1)) p3.pop();
  if (p3.length > 6 || p3.some(k => k && !/^-?\d*[.,]?\d+$/.test(k))) throw new Error(`Mã đề ${made}: Phần III gồm tối đa 6 số, ví dụ -0,5.`);
  const pts = v => Number(cell(v).replace(',', '.')) || 0.25;
  return [made, { p1, p2, p3, pts: { p1: pts(pt1), p3: pts(pt3) } }];
}

// ---------- Excel import: sheet "DapAn" (answer keys) and sheet "DanhSach" (class roster).
// Imports add to what is loaded, so several subjects/classes can be graded in one mixed batch.
$('#xlsx').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const wb = XLSX.read(await file.arrayBuffer());
    const rows = name => (wb.Sheets[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { raw: false, defval: '' }) : []);
    const keys = rows('DapAn').filter(r => cell(r['Mã đề'])).map(r => makeKey({
      made: r['Mã đề'], p1: r['Phần I'], p2: r['Phần II'], p3: P3_COLS.map(c => r[c]), pt1: r['Điểm I'], pt3: r['Điểm III'] }));
    const roster = rows('DanhSach').filter(r => cell(r['SBD']))
      .map(r => [cell(r['SBD']), { name: cell(r['Họ tên']), lop: cell(r['Lớp']) }]);
    if (!keys.length && !roster.length) throw new Error('Không thấy sheet "DapAn" hoặc "DanhSach". Hãy dùng file mẫu.');
    for (const [m, k] of keys) { delete state.keys[findKey(state.keys, m)]; state.keys[m] = k; }
    for (const [sbd, st] of roster) { delete state.roster[findKey(state.roster, sbd)]; state.roster[sbd] = st; }
    save(); render();
    msg(`Đã nhập ${keys.length} mã đề, ${roster.length} học sinh.`);
  } catch (err) { msg(err.message, true); }
};

// ---------- Manual entry / editing, and answer key from a correctly filled sheet
const form = $('#keyForm');
const openForm = (made = '', k = { p1: '', p2: [], p3: [], pts: { p1: 0.25, p3: 0.25 } }) => {
  const f = form.elements, dec = n => String(n).replace('.', ',');
  f.made.value = made; f.p1.value = k.p1; f.p2.value = k.p2.join(' '); f.p3.value = k.p3.join('; ');
  f.pt1.value = dec(k.pts.p1); f.pt3.value = dec(k.pts.p3);
  form.hidden = false;
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
};
$('#newKey').onclick = () => openForm();
$('#cancelKey').onclick = () => { form.hidden = true; };
form.onsubmit = e => {
  e.preventDefault();
  const f = form.elements;
  try {
    const [made, key] = makeKey({ made: f.made.value, p1: f.p1.value, p2: f.p2.value, p3: f.p3.value.split(';'), pt1: f.pt1.value, pt3: f.pt3.value });
    delete state.keys[findKey(state.keys, made)];
    state.keys[made] = key;
    save(); render();
    form.hidden = true;
    msg(`Đã lưu đáp án mã đề ${made}.`);
  } catch (err) { msg(err.message, true); }
};
$('#keys').onclick = e => {
  const { edit, del } = e.target.dataset;
  if (edit) openForm(edit, state.keys[edit]);
  if (del && confirm(`Xóa đáp án mã đề ${del}?`)) { delete state.keys[del]; save(); render(); }
};
$('#keycam').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  msg('Đang đọc phiếu đáp án…');
  await new Promise(r => setTimeout(r, 50));
  try {
    const { res } = readSheet(await loadPixels(file));
    if (!/^\d+$/.test(res.made)) throw new Error('không đọc được mã đề');
    const trim = (xs, empty) => { xs = [...xs]; while (xs.length && xs.at(-1) === empty) xs.pop(); return xs; };
    openForm(res.made, {
      p1: trim(res.p1, '').map(a => a || '_').join(''), p2: trim(res.p2, '____'), p3: trim(res.p3, ''),
      pts: state.keys[findKey(state.keys, res.made)]?.pts || { p1: 0.25, p3: 0.25 } });
    msg(res.flags.length ? `Cần sửa tay trước khi lưu: ${res.flags.join(', ')} (dấu ?).` : `Đã đọc đáp án mã đề ${res.made}. Kiểm tra rồi bấm Lưu.`, !!res.flags.length);
  } catch (err) { msg(`Không đọc được phiếu đáp án (${err.message}). Chụp lại thẳng, thấy đủ 4 dấu đen ở 4 góc phiếu.`, true); }
};

$('#template').onclick = () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Mã đề', 'Phần I', 'Phần II', ...P3_COLS, 'Điểm I', 'Điểm III'],
    ['0101', 'ABCDABCDABCDABCDAB', 'DDSS SSDD DDSD SSSS', '-0,5', '0,21', '10', '12,2', '1234', '-12,3', 0.25, 0.25],
  ]), 'DapAn');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['SBD', 'Họ tên', 'Lớp'],
    ['01234567', 'Nguyễn Văn An', '12A1'],
  ]), 'DanhSach');
  XLSX.writeFile(wb, 'mau-dap-an.xlsx');
};

// ---------- Scanning
$('#camera').onchange = $('#photos').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = '';
  for (const [i, file] of files.entries()) {
    msg(`Đang chấm ${files.length > 1 ? `${i + 1}/${files.length}` : ''}…`);
    await new Promise(r => setTimeout(r, 50)); // let the message paint; rAF never fires in a background tab
    try { await scan(file); } catch (err) {
      msg(`${file.name}: không đọc được phiếu (${err.message}). Chụp lại thẳng, thấy đủ 4 dấu đen ở 4 góc phiếu.`, true);
      return;
    }
  }
  msg(files.length > 1 ? `Đã chấm ${files.length} phiếu.` : '');
};

async function loadPixels(file) {
  // createImageBitmap applies the photo's EXIF rotation and, unlike <img>, also decodes in a hidden tab
  const img = await createImageBitmap(file);
  const s = Math.min(1, 2600 / Math.max(img.width, img.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  img.close();
  return ctx.getImageData(0, 0, cv.width, cv.height);
}

async function scan(file) {
  const px = await loadPixels(file);
  const { res, marks } = readSheet(px);

  // a rescanned SBD replaces its old result
  const i = res.sbd.includes('?') || res.sbd.includes('_') ? -1 : state.results.findIndex(r => r.sbd === res.sbd);
  if (i >= 0) state.results.splice(i, 1);
  state.results.unshift(res);
  save();
  showLast(px, marks, res);
}

let lastRes = null; // the card is redrawn in render(), so a new key or roster updates it too

function showLast(px, marks, res) {
  const src = document.createElement('canvas');
  src.width = px.width; src.height = px.height;
  src.getContext('2d').putImageData(px, 0, 0);
  const cv = $('#last canvas'), k = 560 / src.width;
  cv.width = 560; cv.height = Math.round(src.height * k);
  const ctx = cv.getContext('2d');
  ctx.drawImage(src, 0, 0, cv.width, cv.height);
  ctx.lineWidth = 2;
  for (const { at: [x, y], state: st } of marks) {
    if (!st) continue;
    ctx.strokeStyle = st === 'on' ? '#15803d' : '#dc2626';
    ctx.beginPath(); ctx.arc(x * k, y * k, 6, 0, 7); ctx.stroke();
  }
  lastRes = res;
  render();
  $('#last').style.display = 'flex';
}

// ---------- Results
const view = res => {
  const key = state.keys[findKey(state.keys, res.made)], st = state.roster[findKey(state.roster, res.sbd)] || {};
  return { name: st.name || '', lop: st.lop || '', score: key ? score(res, key) : null };
};

function render() {
  if (lastRes) {
    const res = lastRes, r = view(res);
    $('#lastInfo').innerHTML = `
      <div class="muted">SBD ${esc(res.sbd)} · Mã đề ${esc(res.made)}</div>
      <div><b>${esc(r.name || 'Không có trong danh sách')}</b> ${esc(r.lop)}</div>
      <div class="big">${r.score ? r.score.total : '—'}</div>
      ${r.score ? `<div class="muted">Phần I ${r.score.p1} · Phần II ${r.score.p2} · Phần III ${r.score.p3}</div>`
                : `<div class="flag">Chưa có đáp án cho mã đề ${esc(res.made)}</div>`}
      ${res.flags.length ? `<div class="flag">Cần kiểm tra: ${esc(res.flags.join(', '))}</div>` : ''}`;
  }
  const nk = Object.keys(state.keys).length, ns = Object.keys(state.roster).length;
  $('#loaded').textContent = nk || ns ? `Đang dùng: ${nk} mã đề, ${ns} học sinh.` : 'Chưa nhập đáp án.';
  $('#keys').innerHTML = Object.keys(state.keys).sort().map(m => `<span class="chip"><button data-edit="${esc(m)}">Mã đề ${esc(m)}</button>` +
    `<button data-del="${esc(m)}" aria-label="Xóa mã đề ${esc(m)}">×</button></span>`).join('');
  $('#count').textContent = state.results.length;
  $('#rows').innerHTML = state.results.map(res => {
    const r = view(res);
    return `<tr><td>${esc(res.sbd)}</td><td>${esc(r.name)}</td><td>${esc(res.made)}</td>
      <td class="num">${r.score ? r.score.total : '—'}</td><td class="flag">${esc(res.flags.join(', '))}</td></tr>`;
  }).join('');
  $('#stats').innerHTML = stats().map(([title, rows]) => `<h3>${title}</h3><table>
    <thead><tr><th></th><th class="num">Số bài</th><th class="num">Trung bình</th><th class="num">Cao nhất</th><th class="num">Thấp nhất</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(r.group)}</td><td class="num">${r.n}</td><td class="num">${r.avg}</td><td class="num">${r.max}</td><td class="num">${r.min}</td></tr>`).join('')}</tbody></table>`).join('');
}

// Score summary by class and by mã đề (scored sheets only).
function stats() {
  const scored = state.results.map(res => ({ res, v: view(res) })).filter(x => x.v.score);
  const by = (title, keyOf) => {
    const groups = {};
    for (const x of scored) (groups[keyOf(x)] ??= []).push(x.v.score.total);
    const rows = Object.entries(groups).sort().map(([group, t]) => ({ group, n: t.length,
      avg: Math.round(t.reduce((a, b) => a + b, 0) / t.length * 100) / 100, max: Math.max(...t), min: Math.min(...t) }));
    return [title, rows];
  };
  return scored.length ? [by('Thống kê theo lớp', x => x.v.lop || '(không có trong danh sách)'), by('Thống kê theo mã đề', x => x.res.made)] : [];
}

$('#export').onclick = () => {
  if (!state.results.length) return msg('Chưa có kết quả để xuất.', true);
  const rows = state.results.map(res => {
    const r = view(res), s = r.score || {};
    const row = { 'SBD': res.sbd, 'Họ tên': r.name, 'Lớp': r.lop, 'Mã đề': res.made,
      'Phần I': s.p1 ?? '', 'Phần II': s.p2 ?? '', 'Phần III': s.p3 ?? '', 'Tổng': s.total ?? '',
      'Cần kiểm tra': res.flags.join(', ') };
    res.p1.forEach((a, i) => (row[`I.${i + 1}`] = a));
    res.p2.forEach((a, i) => (row[`II.${i + 1}`] = a));
    res.p3.forEach((a, i) => (row[`III.${i + 1}`] = a));
    return row;
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'KetQua'); // strings stay text: SBD keeps leading zeros
  const st = stats().flatMap(([title, rs]) => rs.map(r => ({ 'Nhóm': `${title.replace('Thống kê theo ', '')}: ${r.group}`,
    'Số bài': r.n, 'Trung bình': r.avg, 'Cao nhất': r.max, 'Thấp nhất': r.min })));
  if (st.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(st), 'ThongKe');
  XLSX.writeFile(wb, `ket-qua-${new Date().toISOString().slice(0, 10)}.xlsx`);
};

$('#clear').onclick = () => {
  if (!state.results.length || !confirm(`Xóa toàn bộ ${state.results.length} kết quả đã chấm? Hãy xuất Excel trước nếu cần giữ lại.`)) return;
  state.results = [];
  save(); render();
  $('#last').style.display = 'none';
  lastRes = null;
};

function msg(text, err = false) {
  $('#msg').textContent = text;
  $('#msg').className = err ? 'err' : '';
}

// ---------- PIN lock
const vault = () => JSON.parse(localStorage.getItem(VAULT) || 'null');
function showLock() {
  const setup = !vault();
  $('#lockHint').textContent = setup
    ? 'Đặt mã PIN (ít nhất 6 ký tự) để bảo vệ đáp án và điểm học sinh trên máy này.'
    : 'Nhập mã PIN để mở.';
  $('#pin2').hidden = !setup; $('#pin2').required = setup;
  $('#lockBtn').textContent = setup ? 'Đặt mã PIN' : 'Mở khóa';
  $('#forgot').hidden = setup;
  $('#lockMsg').textContent = '';
  $('#lock').hidden = false; $('main').inert = true;
  $('#pin').value = ''; $('#pin2').value = '';
  $('#pin').focus();
}
$('#lockForm').onsubmit = async e => {
  e.preventDefault();
  const pin = $('#pin').value, v = vault();
  $('#lockBtn').disabled = true; $('#lockMsg').textContent = '';
  try {
    if (v) {
      salt = unb64(v.salt);
      aesKey = await deriveKey(pin, salt);
      try {
        state = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, aesKey, unb64(v.data))));
      } catch { aesKey = null; throw new Error('Sai mã PIN.'); }
    } else {
      if (pin.length < 6) throw new Error('Mã PIN cần ít nhất 6 ký tự.');
      if (pin !== $('#pin2').value) throw new Error('Hai lần nhập mã PIN không khớp.');
      salt = crypto.getRandomValues(new Uint8Array(16));
      aesKey = await deriveKey(pin, salt);
      state = JSON.parse(localStorage.getItem(LEGACY) || '{"keys":{},"roster":{},"results":[]}'); // data from before PINs existed
      save();
      await saving;
      localStorage.removeItem(LEGACY);
    }
    $('#lock').hidden = true; $('main').inert = false;
    render();
    idle();
  } catch (err) { $('#lockMsg').textContent = err.message; }
  finally { $('#lockBtn').disabled = false; }
};

// Locking = reload: drops the key and every decrypted value from memory.
const lockNow = async () => { await saving; location.reload(); };
let idleTimer;
const idle = () => { clearTimeout(idleTimer); idleTimer = setTimeout(lockNow, IDLE_MS); };
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => aesKey && idle(), { passive: true });
$('#lockNow').onclick = lockNow;

const wipeAll = () => { // the offline cache holds only app files, so it stays
  localStorage.removeItem(VAULT); localStorage.removeItem(LEGACY);
  location.reload();
};
$('#wipe').onclick = async () => {
  if (confirm('Xóa toàn bộ đáp án, danh sách và kết quả trên máy này? Không thể hoàn tác. Hãy xuất Excel trước nếu cần.')) { await saving; wipeAll(); }
};
$('#forgot').onclick = () => {
  if (confirm('Không thể mở dữ liệu khi quên mã PIN. Xóa toàn bộ dữ liệu trên máy này để đặt mã PIN mới?')) wipeAll();
};

if (PIN_LOCK) showLock();
else {
  // data encrypted while the PIN was on can't be opened without it: drop it once
  const hadVault = !!vault();
  localStorage.removeItem(VAULT);
  state = JSON.parse(localStorage.getItem(LEGACY) || '{"keys":{},"roster":{},"results":[]}');
  $('#lock').hidden = true; $('main').inert = false;
  $('#lockNow').hidden = true;
  $('#secNote').textContent = 'Giai đoạn thử nghiệm: chưa bật mã PIN, dữ liệu lưu trên máy không mã hóa. '
    + 'Đặt mật khẩu cho iPad, chỉ dùng dữ liệu thử và xóa dữ liệu khi không cần.';
  render();
  if (hadVault) msg('Đã tắt mã PIN: dữ liệu cũ đã được xóa. Hãy nhập lại file Excel và chấm lại.', true);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
