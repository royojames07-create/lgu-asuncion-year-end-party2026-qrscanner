const crypto = require('crypto');
const { query } = require('./db');

const PREFIX = 'ASN26';
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1

function secret() {
  const s = process.env.PASS_SECRET;
  if (!s) {
    if (process.env.PGLITE === '1') return 'local-test-secret';
    throw new Error('PASS_SECRET is not set');
  }
  return s;
}

function sign(passId, series) {
  const msg = series ? `${PREFIX}|S${series}|${passId}` : `${PREFIX}|${passId}`;
  const mac = crypto.createHmac('sha256', secret()).update(msg).digest();
  let out = '';
  for (let i = 0; i < 10; i++) out += B32[mac[i] % 32];
  return out;
}

// QR payload: ASN26-0007-K3J9XQ2M7P (uppercase so the QR stays small and easy to read)
function codeFor(passId, series) {
  return `${PREFIX}-${passId}-${sign(passId, series)}`;
}

function parseCode(raw, series) {
  const text = String(raw || '').trim().toUpperCase();
  const m = /^ASN26-(\d{4,6})-([A-Z2-9]{10})$/.exec(text);
  if (!m) return { ok: false, reason: 'not_lgu_pass' };
  const a = Buffer.from(m[2]);
  const b = Buffer.from(sign(m[1], series));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'bad_signature', passId: m[1] };
  return { ok: true, passId: m[1] };
}

const pad = n => String(n).padStart(4, '0');
const iso = d => (d instanceof Date ? d.toISOString() : String(d || ''));

// ---------- guests ----------
// Read on every request (not cached) so all server instances agree right after a reset.
async function getSeries() {
  const rows = await query(`SELECT value FROM settings WHERE key = 'series'`);
  return Number(rows[0] && rows[0].value) || 0;
}

function toGuest(r, series) {
  const passId = pad(r.id);
  return { passId, name: r.name, office: r.office, category: r.category, code: codeFor(passId, series), createdAt: iso(r.created_at) };
}

async function listGuests() {
  const series = await getSeries();
  return (await query('SELECT id, name, office, category, created_at FROM guests ORDER BY id')).map(r => toGuest(r, series));
}

async function findGuest(passId, series) {
  const id = Number(passId);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const rows = await query('SELECT id, name, office, category, created_at FROM guests WHERE id = $1', [id]);
  return rows[0] ? toGuest(rows[0], series) : null;
}

async function addGuests(list) {
  const clean = list.map(g => ({
    name: String(g.name || '').trim().slice(0, 120),
    office: String(g.office || '').trim().slice(0, 160),
    category: String(g.category || 'Guest').trim().slice(0, 40) || 'Guest'
  })).filter(g => g.name);
  if (!clean.length) return [];
  const rows = await query(
    `INSERT INTO guests (name, office, category)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
     RETURNING id, name, office, category, created_at`,
    [clean.map(g => g.name), clean.map(g => g.office), clean.map(g => g.category)]
  );
  const series = await getSeries();
  return rows.sort((a, b) => a.id - b.id).map(r => toGuest(r, series));
}

// Removes guests; their pass numbers are never reused, so a deleted guest's QR code reads as "not on the guest list".
async function deleteGuests(passIds) {
  const ids = passIds.map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
  if (!ids.length) return 0;
  const rows = await query('DELETE FROM guests WHERE id = ANY($1::int[]) RETURNING id', [ids]);
  return rows.length;
}

// Corrects a guest's name, office or category. The QR code depends only on the pass number,
// so passes already sent out keep working. Entries in the current gate log are corrected too.
async function updateGuest(passId, g) {
  const id = Number(passId);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const name = String(g.name || '').trim().slice(0, 120);
  if (!name) { const e = new Error('Name is required.'); e.code = 'no_name'; throw e; }
  const office = String(g.office || '').trim().slice(0, 160);
  const category = String(g.category || 'Guest').trim().slice(0, 40) || 'Guest';
  const rows = await query(
    `WITH g AS (UPDATE guests SET name = $2, office = $3, category = $4 WHERE id = $1
                RETURNING id, name, office, category, created_at),
          s AS (UPDATE scans SET name = g.name, office = g.office FROM g WHERE scans.pass_id = $5)
     SELECT * FROM g`,
    [id, name, office, category, pad(id)]);
  return rows[0] ? toGuest(rows[0], await getSeries()) : null;
}

// Starts pass numbers again at 0001. Only allowed when the guest list is empty.
// Moves to a new pass series (old QR codes become invalid) and archives the scan log, all in one transaction.
async function resetNumbering() {
  await query(`DO $$
    BEGIN
      LOCK TABLE guests, scans, settings IN EXCLUSIVE MODE;
      IF EXISTS (SELECT 1 FROM guests) THEN RAISE EXCEPTION 'guests_exist'; END IF;
      INSERT INTO scans_archive SELECT (SELECT value::int FROM settings WHERE key = 'series'), s.* FROM scans s;
      DELETE FROM scans;
      PERFORM setval(pg_get_serial_sequence('guests', 'id'), 1, false);
      UPDATE settings SET value = (value::int + 1)::text WHERE key = 'series';
      INSERT INTO settings (key, value) VALUES ('log_cleared_at', (extract(epoch FROM now()) * 1000)::bigint::text)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END $$`).catch(e => {
    if (/guests_exist/.test(e.message)) { const err = new Error('Delete every guest before resetting pass numbers.'); err.code = 'guests_exist'; throw err; }
    throw e;
  });
  return getSeries();
}

// Clears the gate log (e.g. after a test run) so every pass can be admitted again.
// Rows are copied to scans_archive first; runs as one transaction.
async function clearLog() {
  const [{ n }] = await query(`SELECT count(*)::int AS n FROM scans`);
  await query(`DO $$
    BEGIN
      LOCK TABLE scans IN EXCLUSIVE MODE;
      INSERT INTO scans_archive SELECT (SELECT value::int FROM settings WHERE key = 'series'), s.* FROM scans s;
      DELETE FROM scans;
      INSERT INTO settings (key, value) VALUES ('log_cleared_at', (extract(epoch FROM now()) * 1000)::bigint::text)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END $$`);
  return n;
}

// ---------- scans ----------
// A scan costs two database round trips: (1) read the pass series, the guest and any earlier copy of this scan together,
// (2) record the scan with one statement that admits, or logs a repeat, atomically.
// opts.scanId makes re-sending safe (offline sync, retries): the same scanId always returns the first answer.
// opts.at is the time a scan happened on a phone that was offline.
const STATUS = { ADMITTED: 'admitted', 'ALREADY SCANNED': 'duplicate', INVALID: 'invalid' };
function cleanAt(at) {
  const t = Date.parse(at || '');
  if (!t) return null;
  const now = Date.now();
  return t > now - 3 * 86400000 && t < now + 5 * 60000 ? new Date(t).toISOString() : null;
}

async function scan(raw, gate, opts = {}) {
  gate = String(gate || 'Gate').trim().slice(0, 40) || 'Gate';
  const scanId = /^[A-Za-z0-9-]{8,64}$/.test(opts.scanId || '') ? opts.scanId : null;
  const at = cleanAt(opts.at);
  const text = String(raw || '').trim().toUpperCase();
  const m = /^ASN26-(\d{4,6})-([A-Z2-9]{10})$/.exec(text);

  const logInvalid = async (passId) => {
    const r = await query(
      `INSERT INTO scans (pass_id, gate, result, scan_id, at) VALUES ($1, $2, 'INVALID', $3, COALESCE($4::timestamptz, now()))
       ON CONFLICT (scan_id) WHERE scan_id IS NOT NULL DO UPDATE SET scan_id = EXCLUDED.scan_id RETURNING at`,
      [String(passId).slice(0, 60), gate, scanId, at]);
    return iso(r[0].at);
  };

  if (!m) return { status: 'invalid', reason: 'not_lgu_pass', at: await logInvalid(String(raw || '').trim()), gate };

  const [row] = await query(
    `SELECT s.value::int AS series, g.id, g.name, g.office, g.category, g.created_at,
            p.result AS prior_result, p.at AS prior_at, p.gate AS prior_gate
     FROM settings s
     LEFT JOIN guests g ON g.id = $1
     LEFT JOIN scans p ON p.scan_id = $2
     WHERE s.key = 'series'`,
    [Number(m[1]), scanId]
  );
  const series = row ? row.series : 0;
  const parsed = parseCode(text, series);
  if (!parsed.ok) return { status: 'invalid', reason: parsed.reason, at: await logInvalid(parsed.passId || text), gate };
  if (!row || row.id == null) return { status: 'invalid', reason: 'not_on_list', passId: parsed.passId, at: await logInvalid(parsed.passId), gate };
  const guest = toGuest(row, series);

  if (row.prior_result) { // this exact scan was already recorded: answer the same way again
    const status = STATUS[row.prior_result] || 'invalid';
    const out = { status, guest: pub(guest), at: iso(row.prior_at), gate: row.prior_gate, replay: true };
    if (status === 'duplicate') {
      const [f] = await query(`SELECT at, gate FROM scans WHERE pass_id = $1 AND result = 'ADMITTED'`, [guest.passId]);
      out.first = f ? { at: iso(f.at), gate: f.gate } : null;
    }
    return out;
  }

  // The unique index allows one ADMITTED row per pass: the first insert wins, otherwise a repeat is logged.
  const [r] = await query(
    `WITH ins AS (
       INSERT INTO scans (pass_id, name, office, gate, result, scan_id, at)
       VALUES ($1, $2, $3, $4, 'ADMITTED', $5, COALESCE($6::timestamptz, now()))
       ON CONFLICT (pass_id) WHERE result = 'ADMITTED' DO NOTHING RETURNING at
     ), dup AS (
       INSERT INTO scans (pass_id, name, office, gate, result, scan_id, at)
       SELECT $1, $2, $3, $4, 'ALREADY SCANNED', $5, COALESCE($6::timestamptz, now()) WHERE NOT EXISTS (SELECT 1 FROM ins) RETURNING at
     )
     SELECT (SELECT at FROM ins) AS admitted_at, (SELECT at FROM dup) AS dup_at,
            f.at AS first_at, f.gate AS first_gate,
            (SELECT count(*)::int FROM scans WHERE pass_id = $1) + 1 AS attempts
     FROM (SELECT 1) x
     LEFT JOIN LATERAL (SELECT at, gate FROM scans WHERE pass_id = $1 AND result = 'ADMITTED' LIMIT 1) f ON true`,
    [guest.passId, guest.name, guest.office, gate, scanId, at]
  );
  if (r.admitted_at) return { status: 'admitted', guest: pub(guest), at: iso(r.admitted_at), gate };
  return {
    status: 'duplicate', guest: pub(guest), at: iso(r.dup_at), gate, attempts: r.attempts,
    first: r.first_at ? { at: iso(r.first_at), gate: r.first_gate } : null
  };
}

// Offline roster for gate phones: names plus a one-way hash of each valid code (codes themselves are never sent,
// so the roster cannot be used to make passes), and the passes already admitted.
async function roster() {
  const [guests, adm] = await Promise.all([
    listGuests(),
    query(`SELECT pass_id FROM scans WHERE result = 'ADMITTED'`)
  ]);
  const h = code => crypto.createHash('sha256').update(code).digest('hex').slice(0, 24);
  return {
    series: await getSeries(),
    guests: guests.map(g => ({ p: g.passId, n: g.name, o: g.office, c: g.category, h: h(g.code) })),
    admitted: adm.map(r => r.pass_id)
  };
}

async function allScans() {
  const rows = await query(`SELECT at, pass_id, name, office, gate, result FROM scans ORDER BY id`);
  return rows.map(r => ({ at: iso(r.at), passId: r.pass_id, name: r.name, office: r.office, gate: r.gate, result: r.result }));
}

function serverInfo() {
  let db = 'local';
  try {
    const host = new URL(process.env.DATABASE_URL || process.env.POSTGRES_URL || '').hostname;
    const m = /\.([a-z]{2}-[a-z]+-\d)\./.exec(host);
    db = m ? m[1] : host.split('.').slice(1, 3).join('.');
  } catch {}
  return { region: process.env.VERCEL_REGION || 'local', db };
}

async function summary() {
  const [[c], recent, adm, cleared] = await Promise.all([
    query(`SELECT (SELECT count(*) FROM guests)::int AS total,
                  count(*) FILTER (WHERE result = 'ADMITTED')::int AS admitted,
                  count(*) FILTER (WHERE result = 'ALREADY SCANNED')::int AS duplicates,
                  count(*) FILTER (WHERE result = 'INVALID')::int AS invalid
           FROM scans`),
    query(`SELECT at, pass_id, name, office, gate, result FROM scans ORDER BY id DESC LIMIT 200`),
    query(`SELECT pass_id, at, gate FROM scans WHERE result = 'ADMITTED'`),
    query(`SELECT value FROM settings WHERE key = 'log_cleared_at'`)
  ]);
  const admissions = {};
  for (const r of adm) admissions[r.pass_id] = { at: iso(r.at), gate: r.gate };
  return {
    totalGuests: c.total,
    admitted: c.admitted,
    duplicates: c.duplicates,
    invalid: c.invalid,
    admissions,
    clearedAt: cleared[0] ? Number(cleared[0].value) : 0,
    server: serverInfo(),
    recent: recent.map(r => ({ at: iso(r.at), passId: r.pass_id, name: r.name, office: r.office, gate: r.gate, result: r.result }))
  };
}

function pub(g) {
  return { passId: g.passId, name: g.name, office: g.office, category: g.category };
}

// ---------- http helpers ----------
// Only guest management needs a PIN. Scanning and the gate log are open to anyone with the link.
function pinOk(req) {
  const want = process.env.ADMIN_PIN;
  if (!want) return process.env.PGLITE === '1';
  const got = String(req.headers['x-admin-pin'] || '');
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

module.exports = { codeFor, parseCode, getSeries, listGuests, addGuests, updateGuest, deleteGuests, resetNumbering, clearLog, allScans, scan, roster, summary, pinOk, send, readBody, handler };
