{
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};

const EVENT = {
  title: 'LGU Asuncion Year-End Party 2026',
  when: 'Friday, December 18, 2026 · 5:00 PM',
  where: 'Asuncion Cultural and Sports Center',
  dress: 'Cocktail · Emerald Green, Deep Burgundy or Navy Blue'
};

const S = { pin: store.get('yep.pin') || '', gate: store.get('yep.gate') || '', admin: false, mine: [], guests: [], log: null };

// ---------- time ----------
function fmtTime(at, withDate) {
  const d = new Date(at);
  if (isNaN(d)) return at || '';
  const o = { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' };
  if (withDate) Object.assign(o, { month: 'short', day: 'numeric' });
  return d.toLocaleString('en-PH', o);
}

// ---------- api ----------
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', 'x-admin-pin': S.pin },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(data.message || data.error || res.statusText); e.status = res.status; e.code = data.error; throw e; }
  return data;
}

// ---------- sign in ----------
async function signIn(pin, gate) {
  S.pin = pin;
  const r = await api('/api/session');
  S.gate = gate; S.admin = !!r.admin;
  store.set('yep.pin', pin); store.set('yep.gate', gate);
  showApp();
}

function showLogin(msg) {
  $('#app').hidden = true; $('#login').hidden = false;
  if (S.gate && !$('#gateName').value) $('#gateName').value = S.gate;
  $('#loginErr').hidden = !msg; $('#loginErr').textContent = msg || '';
}

function showApp() {
  $('#login').hidden = true; $('#app').hidden = false;
  $('#whoGate').textContent = S.gate;
  $('#tabGuests').hidden = !S.admin;
  $('#logClear').hidden = !S.admin;
  try { S.mine = JSON.parse(store.get('yep.mine.' + S.gate) || '[]'); } catch { S.mine = []; }
  renderMine();
  selectTab('scan');
  refreshLog();
}

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.submitter || $('#loginForm .btn');
  btn.disabled = true;
  try { await signIn($('#pin').value.trim(), $('#gateName').value.trim() || 'Main Gate'); }
  catch (err) { showLogin(err.status === 401 ? 'That admin PIN is not correct. Leave it blank to scan only.' : 'Cannot reach the server: ' + err.message); }
  btn.disabled = false;
});

$('#signOut').addEventListener('click', () => {
  stopCam(); store.del('yep.pin'); S.pin = ''; $('#pin').value = ''; showLogin();
});

// ---------- tabs ----------
$$('[role=tab]').forEach(b => b.addEventListener('click', () => selectTab(b.dataset.tab)));
function selectTab(t) {
  $$('[role=tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
  $$('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + t; });
  if (t !== 'scan') stopCam();
  if (t === 'log') refreshLog();
  if (t === 'guests') loadGuests();
}

// ---------- camera scanning ----------
const video = $('#video');
const work = document.createElement('canvas');
const wctx = work.getContext('2d', { willReadFrequently: true });
let stream = null, detector = null, raf = 0, busy = false, facing = 'environment', lastCode = '', lastAt = 0, torchOn = false;

if ('BarcodeDetector' in window) {
  BarcodeDetector.getSupportedFormats?.().then(f => { if (f.includes('qr_code')) detector = new BarcodeDetector({ formats: ['qr_code'] }); }).catch(() => {});
}

async function startCam() {
  if (!navigator.mediaDevices?.getUserMedia) {
    camMsg('This browser cannot open the camera here. Use the handheld scanner box below, or open the site over https.');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
  } catch (e) {
    camMsg(e.name === 'NotAllowedError' ? 'Camera permission was refused. Allow camera access in the browser settings, then try again.' : 'Could not open the camera (' + e.name + ').');
    return;
  }
  video.srcObject = stream;
  await video.play().catch(() => {});
  $('#camMsg').hidden = true;
  $('.stage').classList.add('scanning');
  $('#camBtn').textContent = 'Stop camera';
  $('#flipBtn').hidden = false;
  const track = stream.getVideoTracks()[0];
  try {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
  } catch {}
  $('#torchBtn').hidden = !(track.getCapabilities && track.getCapabilities().torch);
  loop();
}

function stopCam() {
  cancelAnimationFrame(raf);
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null; video.srcObject = null; torchOn = false;
  $('.stage').classList.remove('scanning');
  $('#camMsg').hidden = false;
  $('#camBtn').textContent = 'Start camera';
  $('#flipBtn').hidden = true; $('#torchBtn').hidden = true;
}

function camMsg(t) { $('#camMsg p').textContent = t; $('#camMsg').hidden = false; }

$('#camBtn').addEventListener('click', () => { unlockAudio(); stream ? stopCam() : startCam(); });
$('#flipBtn').addEventListener('click', () => { facing = facing === 'environment' ? 'user' : 'environment'; stopCam(); startCam(); });
$('#torchBtn').addEventListener('click', async () => {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  torchOn = !torchOn;
  try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { torchOn = false; }
});

// Decode loop. Native BarcodeDetector (Android Chrome) runs on every frame.
// jsQR (iPhone and others) reads a small crop of the square instead of the whole frame, which is several times faster;
// it alternates a tight crop (codes held farther away) with a wider one (codes held close).
let lastTick = 0, flip = false;
function grab() {
  const vw = video.videoWidth, vh = video.videoHeight, side = Math.min(vw, vh);
  const crop = side * (flip ? 0.62 : 0.92), out = flip ? 360 : 440;
  flip = !flip;
  work.width = out; work.height = out;
  wctx.drawImage(video, (vw - crop) / 2, (vh - crop) / 2, crop, crop, 0, 0, out, out);
  return wctx.getImageData(0, 0, out, out);
}
async function loop(ts = 0) {
  raf = requestAnimationFrame(loop);
  if (busy || checking || !stream || video.readyState < 2 || !$('#result').hidden) return;
  if (!detector && ts - lastTick < 30) return;
  lastTick = ts;
  busy = true;
  try {
    let text = '';
    if (detector) {
      const codes = await detector.detect(video);
      text = codes[0]?.rawValue || '';
    } else if (window.jsQR) {
      const img = grab();
      text = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data || '';
    }
    if (text && !(text === lastCode && Date.now() - lastAt < 2500)) {
      lastCode = text; lastAt = Date.now();
      await check(text);
    }
  } catch {}
  busy = false;
}

$('#manualForm').addEventListener('submit', async e => {
  e.preventDefault();
  const v = $('#manual').value.trim();
  if (!v) return;
  unlockAudio();
  $('#manual').value = '';
  await check(v);
});

// ---------- verify with server ----------
let checking = false, logSoon = 0;
async function check(code) {
  if (checking || !$('#result').hidden) return;
  checking = true;
  $('.stage').classList.add('checking');          // instant feedback while the server answers
  try { navigator.vibrate?.(25); } catch {}
  const t0 = performance.now();
  try {
    const r = await api('/api/scan', { method: 'POST', body: { code, gate: S.gate } });
    r.ms = Math.round(performance.now() - t0);
    showResult(r);
    remember(r, code);
    bumpTally(r.status);
    clearTimeout(logSoon); logSoon = setTimeout(refreshLog, 2000); // refresh totals after the rush, not on every scan
  } catch (e) {
    showResult({ status: 'error', message: e.message });
  }
  $('.stage').classList.remove('checking');
  checking = false;
}
function bumpTally(status) {
  const inc = id => { const el = $(id); el.textContent = String((Number(el.textContent) || 0) + 1); };
  if (status === 'admitted') inc('#tAdm');
  if (status === 'duplicate') inc('#tDup');
}

const REASONS = {
  not_lgu_pass: 'This QR code is not an LGU Asuncion Year-End Party gate pass.',
  bad_signature: 'This pass failed the security check. It may be altered or copied by hand.',
  not_on_list: 'The pass number is not on the guest list. Refer the guest to the MHRMO desk.'
};

let rTimer = 0;
function showResult(r) {
  const box = $('#result');
  box.className = 'result ' + r.status;
  const g = r.guest || {};
  const set = (id, t) => { $(id).textContent = t || ''; $(id).hidden = !t; };
  if (r.status === 'admitted') {
    set('#rKicker', 'Gate pass verified · ' + (g.category || 'Guest'));
    set('#rTitle', 'Welcome!');
    set('#rName', g.name);
    set('#rOffice', g.office);
    set('#rDetail', 'Pass no. ' + g.passId + ' · admitted ' + fmtTime(r.at) + ' at ' + r.gate + '. Enjoy the celebration!');
    beep('ok');
  } else if (r.status === 'duplicate') {
    set('#rKicker', 'Pass no. ' + g.passId);
    set('#rTitle', 'Already scanned');
    set('#rName', g.name);
    set('#rOffice', g.office);
    set('#rDetail', 'This QR code was already used to enter at ' + fmtTime(r.first?.at, true) + ' through ' + (r.first?.gate || 'a gate') +
      '. Scan attempts so far: ' + (r.attempts || 2) + '. Do not admit again without checking with the event marshal.');
    beep('warn');
  } else if (r.status === 'invalid') {
    set('#rKicker', 'Not admitted');
    set('#rTitle', 'Invalid pass');
    set('#rName', '');
    set('#rOffice', r.passId ? 'Pass no. ' + r.passId : '');
    set('#rDetail', REASONS[r.reason] || 'This code could not be verified.');
    beep('bad');
  } else {
    set('#rKicker', 'Connection problem');
    set('#rTitle', 'Try again');
    set('#rName', ''); set('#rOffice', '');
    set('#rDetail', 'The scan could not be checked against the guest list (' + (r.message || 'network error') + '). Check the internet connection and scan again.');
    beep('bad');
  }
  $('#rSpeed').textContent = r.ms ? `Checked in ${(r.ms / 1000).toFixed(2)} s` : '';
  box.hidden = false;
  $('#rClose').focus();
  clearTimeout(rTimer);
  const bar = $('#rTimer');
  bar.style.transition = 'none'; bar.style.width = '100%';
  if (r.status === 'admitted') {
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transition = 'width 1.8s linear'; bar.style.width = '0%'; }));
    rTimer = setTimeout(closeResult, 1800);
  }
}
function closeResult() { clearTimeout(rTimer); $('#result').hidden = true; lastAt = Date.now(); }
$('#rClose').addEventListener('click', closeResult);
$('#result').addEventListener('click', e => { if ($('#result').classList.contains('admitted') && e.target !== $('#rClose')) closeResult(); });
document.addEventListener('keydown', e => { if (!$('#result').hidden && (e.key === 'Escape' || e.key === 'Enter')) { e.preventDefault(); closeResult(); $('#manual').focus(); } });

function remember(r, code) {
  S.mine.unshift({ status: r.status, at: r.at || new Date().toISOString(), name: r.guest?.name || (r.status === 'invalid' ? 'Invalid code' : ''), office: r.guest?.office || (r.passId ? 'Pass ' + r.passId : String(code).slice(0, 28)) });
  S.mine = S.mine.slice(0, 50);
  store.set('yep.mine.' + S.gate, JSON.stringify(S.mine));
  renderMine();
}
const LABEL = { admitted: 'Admitted', duplicate: 'Already scanned', invalid: 'Invalid', error: 'Error' };
function renderMine() {
  const items = S.mine.filter(m => m.status !== 'error');
  $('#mine').innerHTML = items.length ? items.map(m => `<li class="${esc(m.status)}"><span class="t">${esc(fmtTime(m.at))}</span><span><div class="n">${esc(m.name)}</div><div class="o">${esc(m.office)}</div></span><span class="chip ${esc(m.status)}">${esc(LABEL[m.status])}</span></li>`).join('')
    : '<li class="empty">No scans yet on this device.</li>';
}

// ---------- sounds ----------
let actx = null;
function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch {} }
function beep(kind) {
  try { navigator.vibrate?.(kind === 'ok' ? 120 : [200, 80, 200, 80, 200]); } catch {}
  if (!actx) return;
  const tones = kind === 'ok' ? [[880, 0, .12], [1320, .14, .16]] : kind === 'warn' ? [[440, 0, .2], [440, .28, .2], [440, .56, .2]] : [[200, 0, .5]];
  for (const [f, t, d] of tones) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = kind === 'bad' ? 'sawtooth' : 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(.0001, actx.currentTime + t);
    g.gain.exponentialRampToValueAtTime(.35, actx.currentTime + t + .02);
    g.gain.exponentialRampToValueAtTime(.0001, actx.currentTime + t + d);
    o.connect(g).connect(actx.destination); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + d + .05);
  }
}

// ---------- log & tallies ----------
let logTimer = 0;
async function refreshLog() {
  clearTimeout(logTimer);
  try {
    const d = await api('/api/log');
    S.log = d;
    // A cleared log also clears this device's "Scanned at this gate" list.
    if (d.clearedAt && String(d.clearedAt) !== store.get('yep.cleared')) {
      const keep = S.mine.filter(m => new Date(m.at).getTime() > d.clearedAt);
      if (keep.length !== S.mine.length) {
        S.mine = keep;
        store.set('yep.mine.' + S.gate, JSON.stringify(S.mine));
        renderMine();
      }
      store.set('yep.cleared', String(d.clearedAt));
    }
    $('#tAdm').textContent = d.admitted; $('#tTot').textContent = d.totalGuests; $('#tDup').textContent = d.duplicates;
    $('#meter').style.width = d.totalGuests ? Math.min(100, d.admitted / d.totalGuests * 100) + '%' : '0';
    $('#sAdm').textContent = d.admitted; $('#sLeft').textContent = Math.max(0, d.totalGuests - d.admitted);
    $('#sDup').textContent = d.duplicates; $('#sInv').textContent = d.invalid;
    if (d.server) $('#srvInfo').textContent = `Server: ${d.server.region} · Database: ${d.server.db}`;
    $('#logStamp').textContent = 'Updated ' + new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    const cls = { ADMITTED: 'admitted', 'ALREADY SCANNED': 'duplicate', INVALID: 'invalid' };
    $('#logBody').innerHTML = d.recent.length ? d.recent.map(r => `<tr>
      <td class="num" data-l="Time">${esc(fmtTime(r.at, true))}</td><td class="num" data-l="Pass">${esc(r.passId)}</td>
      <td data-l="Name">${esc(r.name || '—')}</td><td data-l="Office">${esc(r.office || '—')}</td><td data-l="Gate">${esc(r.gate)}</td>
      <td data-l="Result"><span class="chip ${cls[r.result] || ''}">${esc(r.result)}</span></td></tr>`).join('')
      : '<tr><td colspan="6" class="muted">No scans recorded yet. They will appear here from every gate.</td></tr>';
  } catch (e) {
    $('#logStamp').textContent = 'Offline: ' + e.message;
  }
  if (!$('#app').hidden) logTimer = setTimeout(refreshLog, 15000);
}

$('#logClear').addEventListener('click', async () => {
  const n = S.log ? S.log.admitted + S.log.duplicates + S.log.invalid : 0;
  if (!confirm(`Clear all ${n} scan record${n === 1 ? '' : 's'} from every gate?\n\nUse this after a test run. Every guest can be admitted again, and the counts go back to zero. Download the CSV first if you need a copy.`)) return;
  try {
    const d = await api('/api/log', { method: 'POST', body: { action: 'clear' } });
    await refreshLog();
    $('#logStamp').textContent = `Cleared ${d.cleared} record${d.cleared === 1 ? '' : 's'}.`;
  } catch (e) { $('#logStamp').textContent = 'Not cleared: ' + e.message; }
});
$('#logCsv').addEventListener('click', async () => {
  let rows;
  try { rows = (await api('/api/log?all=1')).scans; }
  catch (e) { $('#logStamp').textContent = 'Download failed: ' + e.message; return; }
  const local = at => fmtTime(at, true);
  download('yep2026-scans.csv', toCsv([['Time (Manila)', 'PassID', 'Name', 'Office', 'Gate', 'Result'], ...rows.map(r => [local(r.at), r.passId, r.name, r.office, r.gate, r.result])]));
});

// ---------- guests ----------
async function loadGuests() {
  try {
    const d = await api('/api/guests');
    S.guests = d.guests;
    renderGuests();
  } catch (e) {
    $('#gBody').innerHTML = `<tr><td colspan="6" class="err">${esc(e.status === 401 ? 'Admin PIN required to manage guests.' : e.message)}</td></tr>`;
  }
}

function renderGuests() {
  const q = $('#gSearch').value.trim().toLowerCase();
  const list = S.guests.filter(g => !q || (g.passId + ' ' + g.name + ' ' + g.office + ' ' + g.category).toLowerCase().includes(q));
  const inCount = S.guests.filter(g => g.admittedAt).length;
  $('#gCount').textContent = `${S.guests.length} · ${inCount} in`;
  $('#gBody').innerHTML = list.length ? list.map(g => `<tr>
    <td data-l="Select"><input type="checkbox" class="sel" value="${esc(g.passId)}" aria-label="Select ${esc(g.name)}"></td>
    <td class="num" data-l="Pass">${esc(g.passId)}</td>
    <td data-l="Name"><b>${esc(g.name)}</b><br><span class="muted">${esc(g.category)}</span></td>
    <td data-l="Office">${esc(g.office || '—')}</td>
    <td data-l="Status">${g.admittedAt ? `<span class="chip admitted">In ${esc(fmtTime(g.admittedAt))}</span> <span class="muted">${esc(g.gate)}</span>` : '<span class="chip">Not yet</span>'}</td>
    <td data-l="Pass"><button class="mini" data-pass="${esc(g.passId)}" type="button">View pass</button></td></tr>`).join('')
    : `<tr><td colspan="6" class="muted">${S.guests.length ? 'No guest matches that search.' : 'No guests yet. Add the names submitted to the MHRMO to create their gate passes.'}</td></tr>`;
  $('#resetNo').hidden = S.guests.length > 0;
}
$('#gSearch').addEventListener('input', renderGuests);
$('#selAll').addEventListener('change', e => $$('.sel').forEach(c => { c.checked = e.target.checked; }));
$('#gBody').addEventListener('click', e => {
  const b = e.target.closest('[data-pass]');
  if (b) openPass(S.guests.find(g => g.passId === b.dataset.pass));
});

async function createGuests(list) {
  $('#addMsg').textContent = 'Saving…';
  try {
    const d = await api('/api/guests', { method: 'POST', body: { guests: list } });
    const c = d.created;
    $('#addMsg').textContent = `Created ${c.length} pass${c.length === 1 ? '' : 'es'}` + (c.length ? `: ${c[0].passId} ${c[0].name}` + (c.length > 1 ? ` to ${c[c.length - 1].passId} ${c[c.length - 1].name}.` : '.') : '.');
    await loadGuests();
    return d.created;
  } catch (e) { $('#addMsg').textContent = 'Not saved: ' + e.message; return []; }
}

$('#addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const made = await createGuests([{ name: $('#gName').value, office: $('#gOffice').value, category: $('#gCat').value }]);
  if (made.length) { $('#gName').value = ''; $('#gName').focus(); openPass(made[0]); }
});

function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.map(r => r.map(s => s.trim())).filter(r => r.some(Boolean));
}

// Works out which column holds the name, office and category.
// Understands a header row (No., Name, Office/Department, Category) or, without one, a leading number column.
const H_NAME = /^(full ?name|names?|guest|employee|employee name|pangalan)$/i;
const H_OFFICE = /^(office|department|dept\.?|agency|unit|division|station|office\/agency)$/i;
const H_CAT = /^(category|type|classification)$/i;
const H_NUM = /^(no\.?|#|num(ber)?|count|seq)$/i;
function toGuests(rows) {
  if (!rows.length) return [];
  let col = { name: 0, office: 1, category: 2 };
  const head = rows[0];
  if (head.some(c => H_NAME.test(c) || H_OFFICE.test(c) || H_CAT.test(c) || H_NUM.test(c))) {
    const find = re => head.findIndex(c => re.test(c));
    const nameAt = find(H_NAME);
    const firstText = head.findIndex(c => !H_NUM.test(c) && !H_OFFICE.test(c) && !H_CAT.test(c));
    col = { name: nameAt >= 0 ? nameAt : firstText, office: find(H_OFFICE), category: find(H_CAT) };
    if (col.office < 0 && col.category < 0) col.office = head.findIndex((c, i) => i > col.name && !H_NUM.test(c));
    rows = rows.slice(1);
  } else {
    const numeric = rows.filter(r => /^\d+\.?$/.test(r[0])).length;
    if (numeric >= rows.length * 0.8) col = { name: 1, office: 2, category: 3 };
  }
  const at = (r, i) => (i >= 0 && r[i]) || '';
  return rows.map(r => ({ name: at(r, col.name), office: at(r, col.office), category: at(r, col.category) || 'Guest' })).filter(g => g.name);
}

$('#csvFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (f) $('#bulk').value = (await f.text()).trim();
});
$('#bulkBtn').addEventListener('click', async () => {
  const list = toGuests(parseCsv($('#bulk').value));
  if (!list.length) { $('#addMsg').textContent = 'Nothing to add yet.'; return; }
  if (list.length > 1000) { $('#addMsg').textContent = `That list has ${list.length} guests. Upload at most 1000 at a time.`; return; }
  const ex = list[0];
  if (!confirm(`Create ${list.length} passes?\n\nFirst guest:\nName: ${ex.name}\nOffice: ${ex.office || '(none)'}\nCategory: ${ex.category}`)) return;
  const made = await createGuests(list);
  if (made.length) { $('#bulk').value = ''; $('#csvFile').value = ''; }
});

$('#guestCsv').addEventListener('click', () => download('yep2026-guest-list.csv',
  toCsv([['PassID', 'Name', 'Office', 'Category', 'QR Code', 'Admitted At', 'Gate'], ...S.guests.map(g => [g.passId, g.name, g.office, g.category, g.code, g.admittedAt, g.gate])])));

// ---------- QR helpers ----------
function makeQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text, /^[0-9A-Z $%*+\-./:]+$/.test(text) ? 'Alphanumeric' : 'Byte');
  qr.make();
  return qr;
}

// ---------- pass image ----------
const imgs = {};
function loadImg(src) {
  return imgs[src] || (imgs[src] = new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; }));
}
function wrap(ctx, text, maxW) {
  const words = String(text).split(/\s+/); const lines = []; let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  return lines;
}

let currentPass = null;
async function openPass(g) {
  if (!g) return;
  currentPass = g;
  $('#passDlg').hidden = false;
  await drawPass($('#passCanvas'), g);
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function orbit(ctx, cx, cy, R, color) {
  ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.globalAlpha = .35; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = .6; ctx.setLineDash([3, 14]); ctx.lineCap = 'round'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, R * .77, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  for (let k = 0; k < 4; k++) { const t = k * Math.PI / 2; ctx.beginPath(); ctx.arc(cx + R * Math.cos(t), cy + R * Math.sin(t), 11, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

// Gate pass image: an event access badge (no office logo or office name on the pass)
async function drawPass(cv, g) {
  const ctx = cv.getContext('2d'); const W = cv.width, H = cv.height;
  try { await Promise.all(['900 40px Archivo', '700 40px Lexend', '400 40px Lexend'].map(f => document.fonts.load(f))); } catch {}
  const wide = on => { if ('fontStretch' in ctx) ctx.fontStretch = on ? 'expanded' : 'normal'; };
  const C = { navy: '#00415a', deep: '#022c3d', sky: '#5bc2f9', azure: '#009cf8', ink: '#0b2230', muted: '#4a6878' };
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);

  // top block
  const top = 640;
  const grad = ctx.createLinearGradient(0, 0, 0, top);
  grad.addColorStop(0, C.navy); grad.addColorStop(1, C.deep);
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, top);
  orbit(ctx, W / 2, 280, 330, C.sky);
  let seed = Number(g.passId) * 9301 + 49297;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 26; i++) { ctx.fillStyle = [C.sky, C.azure, '#ffffff'][i % 3]; ctx.globalAlpha = .25 + rnd() * .35; ctx.beginPath(); ctx.arc(rnd() * W, 30 + rnd() * (top - 120), 3 + rnd() * 6, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  wide(true);
  ctx.fillStyle = C.sky; ctx.font = '700 28px Archivo';
  ctx.fillText('MUNICIPALITY OF ASUNCION', W / 2, 150);
  ctx.fillStyle = '#fff'; ctx.font = '900 104px Archivo';
  ctx.fillText('YEAR-END', W / 2, 270, W - 120);
  ctx.fillText('PARTY 2026', W / 2, 384, W - 120);
  // pill
  ctx.font = '800 28px Archivo';
  const pill = 'GATE PASS', pw = ctx.measureText(pill).width + 64;
  ctx.fillStyle = C.sky; rr(ctx, W / 2 - pw / 2, 482, pw, 58, 29); ctx.fill();
  ctx.fillStyle = C.deep; ctx.fillText(pill, W / 2, 521);
  wide(false);

  // QR card overlapping the band
  const qs = 560, qx = (W - qs) / 2, qy = 580;
  ctx.save(); ctx.shadowColor = 'rgba(1,31,44,.35)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 14;
  ctx.fillStyle = '#fff'; rr(ctx, qx - 28, qy - 28, qs + 56, qs + 56, 36); ctx.fill(); ctx.restore();
  ctx.strokeStyle = C.sky; ctx.lineWidth = 6; rr(ctx, qx - 28, qy - 28, qs + 56, qs + 56, 36); ctx.stroke();
  const qr = makeQr(g.code), n = qr.getModuleCount(), cell = Math.floor(qs / n), off = (qs - cell * n) / 2;
  ctx.fillStyle = C.deep;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(qx + off + c * cell, qy + off + r * cell, cell, cell);

  // holder
  let y = qy + qs + 110;
  ctx.fillStyle = C.ink; ctx.font = '700 60px Lexend';
  for (const l of wrap(ctx, g.name, W - 120).slice(0, 2)) { ctx.fillText(l, W / 2, y); y += 68; }
  ctx.font = '400 34px Lexend'; ctx.fillStyle = C.muted;
  ctx.fillText(g.office || g.category, W / 2, y - 14, W - 140); y += 44;
  wide(true); ctx.font = '800 26px Archivo'; ctx.fillStyle = C.azure;
  ctx.fillText(`PASS NO. ${g.passId}  ·  ${String(g.category || 'Guest').toUpperCase()}`, W / 2, y + 6, W - 120);
  wide(false);

  // event details
  const by = H - 236;
  ctx.fillStyle = '#eaf6fd'; rr(ctx, 60, by, W - 120, 160, 26); ctx.fill();
  ctx.fillStyle = C.navy; ctx.font = '700 34px Lexend'; ctx.fillText(EVENT.when, W / 2, by + 52);
  ctx.font = '400 29px Lexend'; ctx.fillText(EVENT.where, W / 2, by + 96);
  ctx.font = '400 25px Lexend'; ctx.fillStyle = C.muted; ctx.fillText('Dress code: ' + EVENT.dress, W / 2, by + 136, W - 170);
  // footer strip
  ctx.fillStyle = C.sky; ctx.fillRect(0, H - 64, W, 64);
  ctx.fillStyle = C.deep; ctx.font = '600 24px Lexend';
  ctx.fillText('Valid for one entry  ·  Present this QR code at the gate  ·  Do not share', W / 2, H - 24, W - 60);
}

$('#passClose').addEventListener('click', () => { $('#passDlg').hidden = true; });
$('#passDlg').addEventListener('click', e => { if (e.target.id === 'passDlg') $('#passDlg').hidden = true; });
$('#passSave').addEventListener('click', () => {
  const g = currentPass;
  $('#passCanvas').toBlob(b => saveBlob(b, `YEP2026-Pass-${g.passId}-${g.name.replace(/[^\w]+/g, '_')}.png`), 'image/png');
});

// ---------- print sheet ----------
function printPasses(list) {
  if (!list.length) { $('#addMsg').textContent = 'Select at least one guest to print.'; return; }
  $('#printArea').innerHTML = list.map(g => `<div class="pp">
    <div class="pp-top"><div><p class="pp-k">Municipality of Asuncion</p><p class="pp-t">Year-End Party 2026</p></div><span class="pp-tag">Gate pass</span></div>
    <div class="pp-body">${makeQr(g.code).createSvgTag({ cellSize: 4, margin: 1, scalable: true })}
      <div><p class="pp-name">${esc(g.name)}</p><p class="pp-off">${esc(g.office || g.category)}</p>
      <p class="pp-meta"><b>${esc(EVENT.when)}</b><br>${esc(EVENT.where)}<br>Dress code: ${esc(EVENT.dress)}</p>
      <p class="pp-no">PASS NO. ${esc(g.passId)} · ${esc(g.category)}</p></div></div>
    <div class="pp-foot">Valid for one entry · Present this QR code at the gate · Do not share</div></div>`).join('');
  setTimeout(() => window.print(), 150);
}
$('#printAll').addEventListener('click', () => printPasses(S.guests));
$('#delSel').addEventListener('click', async () => {
  const ids = $$('.sel:checked').map(c => c.value);
  if (!ids.length) { $('#addMsg').textContent = 'Tick the guests to delete first.'; return; }
  const admitted = S.guests.filter(g => ids.includes(g.passId) && g.admittedAt).length;
  if (!confirm(`Delete ${ids.length} guest${ids.length === 1 ? '' : 's'}? Their QR codes will stop working.` + (admitted ? `\n\n${admitted} of them already entered the venue.` : ''))) return;
  try {
    const d = await api('/api/guests', { method: 'DELETE', body: { passIds: ids } });
    $('#selAll').checked = false;
    await loadGuests();
    $('#addMsg').textContent = `Deleted ${d.deleted} guest${d.deleted === 1 ? '' : 's'}.` + (S.guests.length ? '' : ' The list is empty, so you can now reset pass numbers to start again at 0001.');
  } catch (e) { $('#addMsg').textContent = 'Not deleted: ' + e.message; }
});
$('#resetNo').addEventListener('click', async () => {
  if (!confirm('Start pass numbers again at 0001?\n\nEvery QR code made before now will stop working, and the scan log will be cleared (an archive copy is kept in the database). Only do this before passes are sent out.')) return;
  try {
    await api('/api/guests', { method: 'POST', body: { action: 'reset_numbering' } });
    $('#addMsg').textContent = 'Pass numbers reset. The next guest you add gets pass no. 0001.';
    await loadGuests(); refreshLog();
  } catch (e) { $('#addMsg').textContent = 'Not reset: ' + e.message; }
});
$('#printSel').addEventListener('click', () => { const ids = new Set($$('.sel:checked').map(c => c.value)); printPasses(S.guests.filter(g => ids.has(g.passId))); });

// ---------- files ----------
function toCsv(rows) { return rows.map(r => r.map(v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n'); }
function download(name, text) { saveBlob(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }), name); }
function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------- boot ----------
if (S.gate) signIn(S.pin, S.gate).catch(() => showLogin());
else showLogin();
}
