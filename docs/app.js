import { readSheet, score } from './omr.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// keys: {made: key}, roster: {sbd: {name, lop}}, results: raw answers only. Names and scores are
// looked up at display/export time, so importing a corrected key re-scores every sheet.
const state = JSON.parse(localStorage.getItem('omr') || '{"keys":{},"roster":{},"results":[]}');
const save = () => localStorage.setItem('omr', JSON.stringify(state));

const P3_COLS = ['III.1', 'III.2', 'III.3', 'III.4', 'III.5', 'III.6'];
const cell = v => String(v ?? '').trim();

// ---------- Excel import: sheet "DapAn" (answer keys) and sheet "DanhSach" (class roster)
$('#xlsx').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const wb = XLSX.read(await file.arrayBuffer());
    const rows = name => (wb.Sheets[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { raw: false, defval: '' }) : []);
    const keys = {}, roster = {};
    for (const r of rows('DapAn')) {
      const made = cell(r['Mã đề']).padStart(3, '0');
      if (!cell(r['Mã đề'])) continue;
      const p3 = P3_COLS.map(c => cell(r[c]));
      while (p3.length && !p3.at(-1)) p3.pop();
      const pts = c => Number(cell(r[c]).replace(',', '.')) || 0.25;
      keys[made] = {
        p1: cell(r['Phần I']).toUpperCase().replace(/[^ABCD]/g, ''),
        p2: cell(r['Phần II']).toUpperCase().replace(/Đ/g, 'D').split(/[\s,;]+/).filter(Boolean),
        p3, pts: { p1: pts('Điểm I'), p3: pts('Điểm III') },
      };
    }
    for (const r of rows('DanhSach')) {
      if (cell(r['SBD'])) roster[cell(r['SBD']).padStart(6, '0')] = { name: cell(r['Họ tên']), lop: cell(r['Lớp']) };
    }
    if (!Object.keys(keys).length && !Object.keys(roster).length) throw new Error('Không thấy sheet "DapAn" hoặc "DanhSach". Hãy dùng file mẫu.');
    if (Object.keys(keys).length) state.keys = keys;
    if (Object.keys(roster).length) state.roster = roster;
    save(); render();
    msg(`Đã nhập ${Object.keys(keys).length} mã đề, ${Object.keys(roster).length} học sinh.`);
  } catch (err) { msg(err.message, true); }
};

$('#template').onclick = () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Mã đề', 'Phần I', 'Phần II', ...P3_COLS, 'Điểm I', 'Điểm III'],
    ['001', 'ABCDABCDABCDABCDAB', 'DDSS SSDD DDSD SSSS', '-0,5', '0,21', '10', '12,2', '1234', '-12,3', 0.25, 0.25],
  ]), 'DapAn');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['SBD', 'Họ tên', 'Lớp'],
    ['102001', 'Nguyễn Văn An', '12A1'],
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
      msg(`${file.name}: không đọc được phiếu (${err.message}). Chụp lại thẳng, đủ 4 vạch đen ở 4 góc.`, true);
      return;
    }
  }
  msg(files.length > 1 ? `Đã chấm ${files.length} phiếu.` : '');
};

async function scan(file) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  URL.revokeObjectURL(img.src);
  const s = Math.min(1, 2600 / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  const { res, marks } = readSheet(ctx.getImageData(0, 0, cv.width, cv.height));

  // a rescanned SBD replaces its old result
  const i = res.sbd.includes('?') || res.sbd.includes('_') ? -1 : state.results.findIndex(r => r.sbd === res.sbd);
  if (i >= 0) state.results.splice(i, 1);
  state.results.unshift(res);
  save(); render();
  showLast(cv, marks, res);
}

function showLast(src, marks, res) {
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
  const r = view(res);
  $('#lastInfo').innerHTML = `
    <div class="muted">SBD ${esc(res.sbd)} · Mã đề ${esc(res.made)}</div>
    <div><b>${esc(r.name || 'Không có trong danh sách')}</b> ${esc(r.lop)}</div>
    <div class="big">${r.score ? r.score.total : '—'}</div>
    ${r.score ? `<div class="muted">Phần I ${r.score.p1} · Phần II ${r.score.p2} · Phần III ${r.score.p3}</div>`
              : `<div class="flag">Chưa có đáp án cho mã đề ${esc(res.made)}</div>`}
    ${res.flags.length ? `<div class="flag">Cần kiểm tra: ${esc(res.flags.join(', '))}</div>` : ''}`;
  $('#last').style.display = 'flex';
}

// ---------- Results
const view = res => {
  const key = state.keys[res.made], st = state.roster[res.sbd] || {};
  return { name: st.name || '', lop: st.lop || '', score: key ? score(res, key) : null };
};

function render() {
  const nk = Object.keys(state.keys).length, ns = Object.keys(state.roster).length;
  $('#loaded').textContent = nk || ns ? `Đang dùng: ${nk} mã đề (${Object.keys(state.keys).join(', ')}), ${ns} học sinh.` : 'Chưa nhập đáp án.';
  $('#count').textContent = state.results.length;
  $('#rows').innerHTML = state.results.map(res => {
    const r = view(res);
    return `<tr><td>${esc(res.sbd)}</td><td>${esc(r.name)}</td><td>${esc(res.made)}</td>
      <td class="num">${r.score ? r.score.total : '—'}</td><td class="flag">${esc(res.flags.join(', '))}</td></tr>`;
  }).join('');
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
  XLSX.writeFile(wb, `ket-qua-${new Date().toISOString().slice(0, 10)}.xlsx`);
};

$('#clear').onclick = () => {
  if (!state.results.length || !confirm(`Xóa toàn bộ ${state.results.length} kết quả đã chấm? Hãy xuất Excel trước nếu cần giữ lại.`)) return;
  state.results = [];
  save(); render();
  $('#last').style.display = 'none';
};

function msg(text, err = false) {
  $('#msg').textContent = text;
  $('#msg').className = err ? 'err' : '';
}

render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
