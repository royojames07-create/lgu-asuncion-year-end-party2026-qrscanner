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
  const ctl = new AbortController();
  const timer = opts.timeout ? setTimeout(() => ctl.abort(), opts.timeout) : 0;
  let res;
  try {
    res = await fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'x-admin-pin': S.pin },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: ctl.signal
    });
  } catch (err) {
    const e = new Error(err.name === 'AbortError' ? 'The server took too long to answer' : 'No internet connection');
    e.network = true; throw e;
  } finally { clearTimeout(timer); }
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(data.message || data.error || res.statusText); e.status = res.status; e.code = data.error; e.network = res.status >= 500; throw e; }
  return data;
}

// ---------- sign in ----------
async function signIn(pin, gate) {
  S.pin = pin;
  let r;
  try { r = await api('/api/session', { timeout: 6000 }); }
  catch (e) {
    if (!e.network || !roster.load()) throw e;
    r = { admin: false }; // offline: open the scanner with the saved guest list
  }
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
  roster.load(); roster.refresh(); netStatus();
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
const newScanId = () => (S.gate.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'gate') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
async function check(code) {
  if (checking || !$('#result').hidden) return;
  checking = true;
  $('.stage').classList.add('checking');          // instant feedback while the server answers
  try { navigator.vibrate?.(25); } catch {}
  const t0 = performance.now();
  const scanId = newScanId();
  let r;
  try {
    r = await api('/api/scan', { method: 'POST', body: { code, gate: S.gate, scanId }, timeout: 4000 });
    r.ms = Math.round(performance.now() - t0);
    setOnline(true);
  } catch (e) {
    if (e.network) { setOnline(false); r = await offlineCheck(code, scanId); }
    else r = { status: 'error', message: e.message };
  }
  showResult(r);
  if (r.status !== 'error') { remember(r, code, scanId); bumpTally(r.status); }
  clearTimeout(logSoon); logSoon = setTimeout(refreshLog, 2000); // refresh totals after the rush, not on every scan
  $('.stage').classList.remove('checking');
  checking = false;
  if (online) sync();
}
function bumpTally(status) {
  const inc = id => { const el = $(id); el.textContent = String((Number(el.textContent) || 0) + 1); };
  if (status === 'admitted') inc('#tAdm');
  if (status === 'duplicate') inc('#tDup');
}

const REASONS = {
  not_lgu_pass: 'This QR code is not an LGU Asuncion Year-End Party gate pass.',
  bad_signature: 'This pass failed the security check. It may be altered or copied by hand.',
  not_on_list: 'The pass number is not on the guest list. Refer the guest to the MHRMO desk.',
  offline_unknown: 'This code is not on the guest list saved on this phone. Refer the guest to the MHRMO desk.'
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
    set('#rDetail', r.first ? 'This QR code was already used to enter at ' + fmtTime(r.first.at, true) + ' through ' + (r.first.gate || 'a gate') +
      '. Scan attempts so far: ' + (r.attempts || 2) + '. Do not admit again without checking with the event marshal.'
      : 'This QR code was already used to enter. Do not admit again without checking with the event marshal.');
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
  $('#rSpeed').textContent = r.offline ? 'Checked offline on this phone. It will sync when the internet is back.' : r.ms ? `Checked in ${(r.ms / 1000).toFixed(2)} s` : '';
  box.classList.toggle('off', !!r.offline);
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

function saveMine() { store.set('yep.mine.' + S.gate, JSON.stringify(S.mine)); renderMine(); }
function remember(r, code, scanId) {
  if (!r.offline && (r.status === 'admitted' || r.status === 'duplicate')) roster.mark(r.guest?.passId || r.passId);
  S.mine.unshift({ scanId, offline: !!r.offline, status: r.status, at: r.at || new Date().toISOString(), name: r.guest?.name || (r.status === 'invalid' ? 'Invalid code' : ''), office: r.guest?.office || (r.passId ? 'Pass ' + r.passId : String(code).slice(0, 28)) });
  S.mine = S.mine.slice(0, 50);
  store.set('yep.mine.' + S.gate, JSON.stringify(S.mine));
  renderMine();
}
const LABEL = { admitted: 'Admitted', duplicate: 'Already scanned', invalid: 'Invalid', error: 'Error', conflict: 'Used at another gate' };
function renderMine() {
  const items = S.mine.filter(m => m.status !== 'error');
  $('#mine').innerHTML = items.length ? items.map(m => `<li class="${esc(m.status)}"><span class="t">${esc(fmtTime(m.at))}</span><span><div class="n">${esc(m.name)}</div><div class="o">${esc(m.note || m.office)}</div></span><span class="chip ${esc(m.status === 'conflict' ? 'duplicate' : m.status)}">${esc(LABEL[m.status])}${m.offline && !m.synced ? ' · offline' : ''}</span></li>`).join('')
    : '<li class="empty">No scans yet on this device.</li>';
}

// ---------- offline mode ----------
// Each gate phone keeps the guest list (names + one-way hashes of valid codes) and the passes already admitted.
// If the server cannot be reached, the phone checks the pass itself, saves the scan, and sends it when the internet is back.
let online = navigator.onLine !== false;
const roster = {
  data: null,
  load() {
    if (this.data) return this.data;
    try { this.data = JSON.parse(store.get('yep.roster') || 'null'); } catch { this.data = null; }
    if (this.data) this.index();
    return this.data;
  },
  index() {
    this.byHash = new Map(this.data.guests.map(g => [g.h, g]));
    this.admitted = new Set([...this.data.admitted, ...Object.keys(offAdmitted.get())]);
  },
  async refresh() {
    try {
      const d = await api('/api/roster', { timeout: 15000 });
      d.savedAt = Date.now();
      this.data = d; this.index();
      store.set('yep.roster', JSON.stringify(d));
      setOnline(true);
    } catch (e) { if (e.network) setOnline(false); }
    netStatus();
  },
  // a pass the server just admitted or saw again: remember it so an offline re-scan is caught
  mark(passId) {
    if (!this.data || !passId || this.admitted.has(passId)) return;
    this.admitted.add(passId); this.data.admitted.push(passId);
    store.set('yep.roster', JSON.stringify(this.data));
  }
};
const queue = {
  get() { try { return JSON.parse(store.get('yep.queue') || '[]'); } catch { return []; } },
  set(q) { store.set('yep.queue', JSON.stringify(q)); netStatus(); }
};

const offAdmitted = {
  get() { try { return JSON.parse(store.get('yep.offadm') || '{}'); } catch { return {}; } },
  set(v) { store.set('yep.offadm', JSON.stringify(v)); }
};

async function sha24(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
}

async function offlineCheck(code, scanId) {
  const at = new Date().toISOString();
  const text = String(code).trim().toUpperCase();
  const r = roster.load();
  if (!r || !crypto.subtle) return { status: 'error', message: 'no internet, and this phone has no saved guest list yet' };
  queue.set([...queue.get(), { scanId, code: text, gate: S.gate, at }]);
  if (!/^ASN26-\d{4,6}-[A-Z2-9]{10}$/.test(text)) return { status: 'invalid', reason: 'not_lgu_pass', at, gate: S.gate, offline: true };
  const g = roster.byHash.get(await sha24(text));
  if (!g) return { status: 'invalid', reason: 'offline_unknown', passId: text.split('-')[1], at, gate: S.gate, offline: true };
  const guest = { passId: g.p, name: g.n, office: g.o, category: g.c };
  const offAdm = offAdmitted.get();
  const local = offAdm[g.p];
  if (roster.admitted.has(g.p) || local) {
    return { status: 'duplicate', guest, at, gate: S.gate, offline: true, first: local || null };
  }
  roster.admitted.add(g.p);
  offAdm[g.p] = { at, gate: S.gate }; offAdmitted.set(offAdm); // survives a reload while still offline
  return { status: 'admitted', guest, at, gate: S.gate, offline: true };
}

let syncing = false;
async function sync() {
  if (syncing) return;
  let q = queue.get();
  if (!q.length) return;
  syncing = true;
  let conflicts = 0;
  for (const item of q.slice()) {
    let r;
    try { r = await api('/api/scan', { method: 'POST', body: item, timeout: 8000 }); }
    catch (e) { if (e.network) { setOnline(false); break; } r = null; } // other errors: drop the item rather than block the queue
    q = queue.get().filter(x => x.scanId !== item.scanId); queue.set(q);
    const m = S.mine.find(x => x.scanId === item.scanId);
    if (m && r) {
      m.synced = true;
      if (m.status === 'admitted' && r.status === 'duplicate') {
        m.status = 'conflict'; conflicts++;
        m.note = `Already used at ${r.first?.gate || 'another gate'}${r.first ? ' at ' + fmtTime(r.first.at) : ''}`;
      }
    }
  }
  saveMine();
  syncing = false;
  if (!queue.get().length) { offAdmitted.set({}); setOnline(true); roster.refresh(); refreshLog(); }
  if (conflicts) showNotice(`${conflicts} pass${conflicts === 1 ? ' that was' : 'es that were'} let in while offline had already been used at another gate. See "Scanned at this gate".`);
}

function setOnline(v) { if (online !== v) { online = v; netStatus(); } }
function netStatus() {
  const n = queue.get().length;
  const el = $('#net');
  el.className = 'net ' + (online ? (n ? 'sync' : 'on') : 'off');
  el.textContent = online ? (n ? `Syncing ${n}…` : 'Online') : `Offline${n ? ` · ${n} to sync` : ''}`;
  const r = roster.data;
  el.title = r ? `Guest list saved on this phone: ${r.guests.length} guests, updated ${new Date(r.savedAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}` : 'No guest list saved on this phone yet';
}
function showNotice(t) { const el = $('#notice'); el.textContent = t; el.hidden = false; }
$('#notice').addEventListener('click', () => { $('#notice').hidden = true; });
window.addEventListener('online', () => { setOnline(true); sync(); });
window.addEventListener('offline', () => setOnline(false));
setInterval(() => { if (!$('#app').hidden) { if (queue.get().length) sync(); } }, 20000);
setInterval(() => { if (!$('#app').hidden && online) roster.refresh(); }, 120000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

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
    const d = await api('/api/log', { timeout: 8000 });
    S.log = d;
    setOnline(true); if (queue.get().length) sync();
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
    if (e.network) setOnline(false);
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

// Names are compared without titles, punctuation, accents, letter case or word order,
// so "HON. DELA CRUZ, JUAN" and "Juan Dela Cruz" count as the same person. Jr./Sr./III are kept.
const TITLES = new Set('hon atty mr mrs ms miss dr dra engr prof arch rev fr sis bro pmaj pcapt plt pltcol pcol pbgen pgen pssg pcpl pmsg psms pems pat patrolman patrolwoman sfo1 sfo2 sfo3 sfo4 fo1 fo2 fo3 insp sinsp cinsp supt'.split(' '));
function normName(name) {
  return String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w && !TITLES.has(w)).sort().join(' ');
}
function dupGroups(guests) {
  const by = new Map();
  for (const g of guests) { const k = normName(g.name); if (k) by.set(k, [...(by.get(k) || []), g]); }
  return [...by.values()].filter(a => a.length > 1);
}
let dupOnly = false;
function renderGuests() {
  const q = $('#gSearch').value.trim().toLowerCase();
  let pool = S.guests;
  if (dupOnly) {
    const groups = dupGroups(S.guests);
    pool = groups.flat();
    $('#addMsg').textContent = groups.length ? `${pool.length} guests share ${groups.length} name${groups.length === 1 ? '' : 's'}. Delete the extra passes you don't need, then click "Show all".` : 'No duplicate names found.';
  }
  const list = pool.filter(g => !q || (g.passId + ' ' + g.name + ' ' + g.office + ' ' + g.category).toLowerCase().includes(q));
  const inCount = S.guests.filter(g => g.admittedAt).length;
  $('#gCount').textContent = `${S.guests.length} · ${inCount} in`;
  $('#gBody').innerHTML = list.length ? list.map(g => `<tr>
    <td data-l="Select"><input type="checkbox" class="sel" value="${esc(g.passId)}" aria-label="Select ${esc(g.name)}"></td>
    <td class="num" data-l="Pass">${esc(g.passId)}</td>
    <td data-l="Name"><b>${esc(g.name)}</b><br><span class="muted">${esc(g.category)}</span></td>
    <td data-l="Office">${esc(g.office || '—')}</td>
    <td data-l="Status">${g.admittedAt ? `<span class="chip admitted">In ${esc(fmtTime(g.admittedAt))}</span> <span class="muted">${esc(g.gate)}</span>` : '<span class="chip">Not yet</span>'}</td>
    <td data-l="Pass"><span class="g-acts"><button class="mini" data-pass="${esc(g.passId)}" type="button">View pass</button><button class="mini" data-edit="${esc(g.passId)}" type="button">Edit</button></span></td></tr>`).join('')
    : `<tr><td colspan="6" class="muted">${S.guests.length ? 'No guest matches that search.' : 'No guests yet. Add the names submitted to the MHRMO to create their gate passes.'}</td></tr>`;
  $('#resetNo').hidden = S.guests.length > 0;
}
$('#gSearch').addEventListener('input', renderGuests);
$('#dupBtn').addEventListener('click', () => {
  dupOnly = !dupOnly;
  $('#dupBtn').textContent = dupOnly ? 'Show all' : 'Find duplicates';
  if (!dupOnly) $('#addMsg').textContent = '';
  renderGuests();
});
$('#selAll').addEventListener('change', e => $$('.sel').forEach(c => { c.checked = e.target.checked; }));
$('#gBody').addEventListener('click', e => {
  const b = e.target.closest('[data-pass]');
  if (b) openPass(S.guests.find(g => g.passId === b.dataset.pass));
  const ed = e.target.closest('[data-edit]');
  if (ed) openEdit(S.guests.find(g => g.passId === ed.dataset.edit));
});

// ---------- edit a guest (the QR code stays the same) ----------
let editing = null;
function openEdit(g) {
  if (!g) return;
  editing = g;
  const cats = $$('#gCat option').map(o => o.value);
  if (!cats.includes(g.category)) cats.push(g.category);
  $('#eCat').innerHTML = cats.map(c => `<option${c === g.category ? ' selected' : ''}>${esc(c)}</option>`).join('');
  $('#eName').value = g.name; $('#eOffice').value = g.office;
  $('#editSub').textContent = `Pass no. ${g.passId}. The QR code does not change, so a pass already sent out keeps working. Send or print the pass again so it shows the new details.`;
  $('#editWarn').hidden = true; $('#editMsg').textContent = ''; $('#editSave').disabled = false;
  $('#editDlg').hidden = false; $('#eName').focus();
}
function editDupCheck() {
  const key = normName($('#eName').value);
  const twin = key && S.guests.find(x => x.passId !== editing.passId && normName(x.name) === key);
  $('#editWarn').hidden = !twin;
  if (twin) $('#editWarn').textContent = `${twin.name} is already on the list as pass no. ${twin.passId}.`;
}
$('#eName').addEventListener('input', editDupCheck);
$('#editCancel').addEventListener('click', () => { $('#editDlg').hidden = true; });
$('#editDlg').addEventListener('click', e => { if (e.target.id === 'editDlg') $('#editDlg').hidden = true; });
$('#editForm').addEventListener('submit', async e => {
  e.preventDefault();
  const body = { passId: editing.passId, name: $('#eName').value.trim(), office: $('#eOffice').value.trim(), category: $('#eCat').value };
  if (!body.name) return;
  $('#editSave').disabled = true; $('#editMsg').textContent = 'Saving…';
  try {
    const d = await api('/api/guests', { method: 'PATCH', body });
    Object.assign(editing, { name: d.guest.name, office: d.guest.office, category: d.guest.category });
    $('#editDlg').hidden = true;
    renderGuests();
    $('#addMsg').textContent = `Saved pass no. ${editing.passId} (${editing.name}). Use "View pass" to save or print the updated pass.`;
    refreshLog();
  } catch (err) { $('#editMsg').textContent = 'Not saved: ' + err.message; $('#editSave').disabled = false; }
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
  const same = S.guests.find(g => normName(g.name) === normName($('#gName').value));
  if (same && !confirm(`${same.name} is already on the list as pass no. ${same.passId}${same.office ? ' (' + same.office + ')' : ''}.\n\nCreate another pass anyway?`)) return;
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
  if (!S.guests.length) await loadGuests();
  const choice = await reviewImport(list);
  if (!choice) return;
  const made = await createGuests(choice);
  if (made.length) { $('#bulk').value = ''; $('#csvFile').value = ''; }
});

function reviewImport(list) {
  const onList = new Map(S.guests.map(g => [normName(g.name), g]));
  const seen = new Map(), fresh = [], dups = [];
  list.forEach((g, i) => {
    const k = normName(g.name);
    if (onList.has(k)) dups.push({ g, why: `already on the list as pass no. ${onList.get(k).passId}` });
    else if (seen.has(k)) dups.push({ g, why: `repeated in this file (row ${seen.get(k) + 1})` });
    else { seen.set(k, i); fresh.push(g); }
  });
  const ex = list[0];
  $('#impSum').innerHTML = `<b>${list.length}</b> guest${list.length === 1 ? '' : 's'} in this list. Check that the first one reads correctly:`;
  $('#impFirst').innerHTML = `<dt>Name</dt><dd>${esc(ex.name)}</dd><dt>Office</dt><dd>${esc(ex.office || '(none)')}</dd><dt>Category</dt><dd>${esc(ex.category)}</dd>`;
  $('#impDup').hidden = !dups.length;
  $('#impDupHead').textContent = `${dups.length} name${dups.length === 1 ? ' looks' : 's look'} like ${dups.length === 1 ? 'a duplicate' : 'duplicates'}:`;
  $('#impDupList').innerHTML = dups.slice(0, 50).map(d => `<li><b>${esc(d.g.name)}</b> <span class="muted">${esc(d.why)}</span></li>`).join('') + (dups.length > 50 ? `<li class="muted">and ${dups.length - 50} more</li>` : '');
  $('#impSkip').textContent = dups.length ? `Create ${fresh.length} pass${fresh.length === 1 ? '' : 'es'}, skip ${dups.length} duplicate${dups.length === 1 ? '' : 's'}` : `Create ${list.length} pass${list.length === 1 ? '' : 'es'}`;
  $('#impSkip').disabled = !fresh.length;
  $('#impAll').hidden = !dups.length;
  $('#impAll').textContent = `Create all ${list.length} anyway`;
  $('#impDlg').hidden = false;
  return new Promise(done => {
    const close = v => { $('#impDlg').hidden = true; $('#impSkip').onclick = $('#impAll').onclick = $('#impCancel').onclick = null; done(v); };
    $('#impSkip').onclick = () => close(dups.length ? fresh : list);
    $('#impAll').onclick = () => close(list);
    $('#impCancel').onclick = () => close(null);
  });
}

// ---------- all pass images as one zip (one folder per office) ----------
$('#zipBtn').addEventListener('click', async () => {
  const ids = new Set($$('.sel:checked').map(c => c.value));
  const list = ids.size ? S.guests.filter(g => ids.has(g.passId)) : S.guests;
  if (!list.length) { $('#addMsg').textContent = 'No guests to make passes for yet.'; return; }
  if (!window.fflate) { $('#addMsg').textContent = 'The zip tool did not load. Reload the page and try again.'; return; }
  if (!ids.size && !confirm(`Make pass images for all ${list.length} guests?\n\nThey are saved as one .zip file with a folder for each office. This can take a minute or two. Tick guests first to download only some.`)) return;
  const btn = $('#zipBtn'); btn.disabled = true;
  const safe = s => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'No office';
  const cv = document.createElement('canvas'); cv.width = $('#passCanvas').width; cv.height = $('#passCanvas').height;
  const files = {}; const used = new Set();
  try {
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      await drawPass(cv, g);
      const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
      let path = `${safe(g.office)}/${g.passId} - ${safe(g.name)}.png`;
      while (used.has(path.toLowerCase())) path = path.replace(/\.png$/, '-2.png');
      used.add(path.toLowerCase());
      files[path] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }]; // PNGs are already compressed
      if (i % 5 === 0 || i === list.length - 1) $('#addMsg').textContent = `Making pass images… ${i + 1} of ${list.length}`;
    }
    $('#addMsg').textContent = 'Packing the zip file…';
    await new Promise(r => setTimeout(r, 30));
    const zipped = fflate.zipSync(files);
    saveBlob(new Blob([zipped], { type: 'application/zip' }), list.length === S.guests.length ? 'YEP2026-gate-passes.zip' : `YEP2026-gate-passes-${list.length}.zip`);
    $('#addMsg').textContent = `Saved ${list.length} pass image${list.length === 1 ? '' : 's'} (${(zipped.length / 1048576).toFixed(0)} MB), one folder per office.`;
  } catch (e) { $('#addMsg').textContent = 'Could not make the zip: ' + e.message; }
  btn.disabled = false;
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

// ---------- print sheet: the same pass image as the download, 4 per page ----------
let printUrls = [];
let printing = false;
async function printPasses(list) {
  if (!list.length) { $('#addMsg').textContent = 'Select at least one guest to print.'; return; }
  if (printing) return;
  printing = true;
  const btns = ['#printAll', '#printSel'].map(x => $(x)); btns.forEach(x => x.disabled = true);
  printUrls.forEach(u => URL.revokeObjectURL(u)); printUrls = [];
  const cv = document.createElement('canvas'); cv.width = $('#passCanvas').width; cv.height = $('#passCanvas').height;
  try {
    for (let i = 0; i < list.length; i++) {
      await drawPass(cv, list[i]);
      const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
      printUrls.push(URL.createObjectURL(blob));
      if (i % 5 === 0 || i === list.length - 1) $('#addMsg').textContent = `Preparing passes for printing… ${i + 1} of ${list.length}`;
    }
    let html = '';
    for (let i = 0; i < list.length; i += 4) {
      html += '<div class="pp-page">' + list.slice(i, i + 4).map((g, k) =>
        `<img class="pp-card" src="${printUrls[i + k]}" alt="Gate pass ${esc(g.passId)}">`).join('') + '</div>';
    }
    $('#printArea').innerHTML = html;
    await Promise.all($$('#printArea img').map(im => im.decode().catch(() => {})));
    const pages = Math.ceil(list.length / 4);
    $('#addMsg').textContent = `${list.length} pass${list.length === 1 ? '' : 'es'} on ${pages} page${pages === 1 ? '' : 's'} (4 per page). Print at 100% scale ("Actual size"), then cut along the grey lines.`;
    window.print();
  } catch (e) { $('#addMsg').textContent = 'Could not prepare the passes: ' + e.message; }
  btns.forEach(x => x.disabled = false);
  printing = false;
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
