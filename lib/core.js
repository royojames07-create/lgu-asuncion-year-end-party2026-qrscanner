const crypto = require('crypto');
const sheets = require('./sheets');

const PREFIX = 'ASN26';
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1

function secret() {
  const s = process.env.PASS_SECRET;
  if (!s) {
    if (process.env.MOCK_SHEETS === '1') return 'local-test-secret';
    throw new Error('PASS_SECRET is not set');
  }
  return s;
}

function sign(passId) {
  const mac = crypto.createHmac('sha256', secret()).update(`${PREFIX}|${passId}`).digest();
  let out = '';
  for (let i = 0; i < 10; i++) out += B32[mac[i] % 32];
  return out;
}

// QR payload: ASN26-0007-K3J9XQ2M7P (uppercase so the QR stays small and easy to read)
function codeFor(passId) {
  return `${PREFIX}-${passId}-${sign(passId)}`;
}

function parseCode(raw) {
  const text = String(raw || '').trim().toUpperCase();
  const m = /^ASN26-(\d{4,6})-([A-Z2-9]{10})$/.exec(text);
  if (!m) return { ok: false, reason: 'not_lgu_pass' };
  const a = Buffer.from(m[2]);
  const b = Buffer.from(sign(m[1]));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'bad_signature', passId: m[1] };
  return { ok: true, passId: m[1] };
}

// Manila time, e.g. 2026-12-18T17:05:12+08:00
function nowManila() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 19) + '+08:00';
}

// ---------- guests ----------
let guestCache = null;
let guestCacheAt = 0;

async function listGuests(fresh) {
  if (!fresh && guestCache && Date.now() - guestCacheAt < 20000) return guestCache;
  const rows = await sheets.readRows('Guests');
  guestCache = rows
    .filter(r => r[0])
    .map(r => ({ passId: String(r[0]).padStart(4, '0'), name: r[1] || '', office: r[2] || '', category: r[3] || 'Guest', code: r[4] || '', createdAt: r[5] || '' }));
  guestCacheAt = Date.now();
  return guestCache;
}

async function addGuests(list) {
  const guests = await listGuests(true);
  let next = guests.reduce((m, g) => Math.max(m, Number(g.passId) || 0), 0) + 1;
  const created = [];
  for (const g of list) {
    const name = String(g.name || '').trim().slice(0, 120);
    if (!name) continue;
    const passId = String(next++).padStart(4, '0');
    created.push({
      passId,
      name,
      office: String(g.office || '').trim().slice(0, 160),
      category: String(g.category || 'Guest').trim().slice(0, 40) || 'Guest',
      code: codeFor(passId),
      createdAt: nowManila()
    });
  }
  if (created.length) {
    await sheets.appendRows('Guests', created.map(g => [g.passId, g.name, g.office, g.category, g.code, g.createdAt]));
    guestCache = null;
  }
  return created;
}

// ---------- scans ----------
async function listScans() {
  const rows = await sheets.readRows('Scans');
  return rows.filter(r => r[0]).map(r => ({
    at: r[0], passId: r[1] || '', name: r[2] || '', office: r[3] || '', gate: r[4] || '', result: r[5] || '', scanId: r[6] || ''
  }));
}

async function scan(raw, gate) {
  gate = String(gate || 'Gate').trim().slice(0, 40) || 'Gate';
  const parsed = parseCode(raw);
  const at = nowManila();
  const scanId = crypto.randomBytes(6).toString('hex');

  if (!parsed.ok) {
    const short = String(raw || '').trim().slice(0, 60);
    await sheets.appendRows('Scans', [[at, parsed.passId || short, '', '', gate, 'INVALID', scanId]]);
    return { status: 'invalid', reason: parsed.reason, at, gate };
  }

  const guest = (await listGuests()).find(g => g.passId === parsed.passId) ||
    (await listGuests(true)).find(g => g.passId === parsed.passId);
  if (!guest) {
    await sheets.appendRows('Scans', [[at, parsed.passId, '', '', gate, 'INVALID', scanId]]);
    return { status: 'invalid', reason: 'not_on_list', passId: parsed.passId, at, gate };
  }

  const before = (await listScans()).filter(s => s.passId === guest.passId && s.result === 'ADMITTED');
  if (before.length) {
    await sheets.appendRows('Scans', [[at, guest.passId, guest.name, guest.office, gate, 'ALREADY SCANNED', scanId]]);
    const attempts = (await listScans()).filter(s => s.passId === guest.passId).length;
    return { status: 'duplicate', guest: pub(guest), first: before[0], at, gate, attempts };
  }

  // Write first, then confirm we were the first admission (guards against two gates scanning at once).
  const range = await sheets.appendRows('Scans', [[at, guest.passId, guest.name, guest.office, gate, 'ADMITTED', scanId]]);
  const admitted = (await listScans()).filter(s => s.passId === guest.passId && s.result === 'ADMITTED');
  if (admitted.length && admitted[0].scanId !== scanId) {
    const m = /^(\w+)!A(\d+)/.exec(range || '');
    if (m) await sheets.updateCell(`${m[1]}!F${m[2]}`, 'ALREADY SCANNED');
    return { status: 'duplicate', guest: pub(guest), first: admitted[0], at, gate, attempts: 2 };
  }
  return { status: 'admitted', guest: pub(guest), at, gate };
}

function pub(g) {
  return { passId: g.passId, name: g.name, office: g.office, category: g.category };
}

async function summary() {
  const [guests, scans] = await Promise.all([listGuests(true), listScans()]);
  const admissions = {};
  for (const s of scans) if (s.result === 'ADMITTED' && !admissions[s.passId]) admissions[s.passId] = { at: s.at, gate: s.gate };
  return {
    totalGuests: guests.length,
    admitted: Object.keys(admissions).length,
    admissions,
    duplicates: scans.filter(s => s.result === 'ALREADY SCANNED').length,
    invalid: scans.filter(s => s.result === 'INVALID').length,
    recent: scans.slice(-60).reverse()
  };
}

// ---------- http helpers ----------
function pinOk(req, kind) {
  const want = kind === 'admin' ? process.env.ADMIN_PIN : process.env.GATE_PIN;
  if (!want) return process.env.MOCK_SHEETS === '1';
  const got = String(req.headers[kind === 'admin' ? 'x-admin-pin' : 'x-gate-pin'] || '');
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function send(res, code, body) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString('utf8');
  return s ? JSON.parse(s) : {};
}

function handler(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (e) {
      console.error(e);
      send(res, 500, { error: 'server_error', message: e.message });
    }
  };
}

module.exports = { codeFor, parseCode, listGuests, addGuests, scan, summary, pinOk, send, readBody, handler };
