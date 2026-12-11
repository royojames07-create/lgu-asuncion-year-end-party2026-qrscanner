// Neon Postgres data layer.
// Tables are created automatically on first use:
//   guests: one row per gate pass
//   scans:  one row per scan attempt. A partial unique index allows only ONE 'ADMITTED' row per pass,
//           so two gates scanning the same pass at the same moment cannot both admit it.
//
// Local testing: set PGLITE=1 to run an in-memory Postgres (no Neon account needed).

// All table setup runs as ONE statement so a cold start costs a single round trip.
// Once the schema is current it only reads one settings row: no DDL, no table locks. (ALTER TABLE
// locks the whole table even when the column exists, and many serverless instances starting at once
// would deadlock on it.) When an upgrade is needed, an advisory lock lets only one instance run it.
const SCHEMA = '2';
const SETUP = `DO $setup$ BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM settings WHERE key = 'schema' AND value = '${SCHEMA}') THEN RETURN; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(2026121800);
  IF to_regclass('public.settings') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM settings WHERE key = 'schema' AND value = '${SCHEMA}') THEN RETURN; END IF;
  END IF;
  CREATE TABLE IF NOT EXISTS guests (
     id         SERIAL PRIMARY KEY,
     name       TEXT NOT NULL,
     office     TEXT NOT NULL DEFAULT '',
     category   TEXT NOT NULL DEFAULT 'Guest',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   );
  CREATE TABLE IF NOT EXISTS scans (
     id      BIGSERIAL PRIMARY KEY,
     at      TIMESTAMPTZ NOT NULL DEFAULT now(),
     pass_id TEXT NOT NULL,
     name    TEXT NOT NULL DEFAULT '',
     office  TEXT NOT NULL DEFAULT '',
     gate    TEXT NOT NULL DEFAULT '',
     result  TEXT NOT NULL CHECK (result IN ('ADMITTED', 'ALREADY SCANNED', 'INVALID'))
   );
  CREATE UNIQUE INDEX IF NOT EXISTS scans_one_admission ON scans (pass_id) WHERE result = 'ADMITTED';
  CREATE INDEX IF NOT EXISTS scans_pass ON scans (pass_id);
  ALTER TABLE scans ADD COLUMN IF NOT EXISTS scan_id TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS scans_scan_id ON scans (scan_id) WHERE scan_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO settings (key, value) VALUES ('series', '0') ON CONFLICT (key) DO NOTHING;
  CREATE TABLE IF NOT EXISTS scans_archive (series INT NOT NULL, LIKE scans);
  ALTER TABLE scans_archive ADD COLUMN IF NOT EXISTS scan_id TEXT;
  INSERT INTO settings (key, value) VALUES ('schema', '${SCHEMA}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
END $setup$`;

let run = null;
let ready = null;

function connect() {
  if (run) return run;
  if (process.env.PGLITE === '1') {
    const { PGlite } = require('@electric-sql/pglite');
    const pg = new PGlite();
    run = async (text, params = []) => (await pg.query(text, params)).rows;
  } else {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    const { neon } = require('@neondatabase/serverless');
    const sql = neon(url);
    run = (text, params = []) => sql.query(text, params);
  }
  return run;
}

// deadlock / serialization failure / lock timeout: safe to try again
const RETRY = new Set(['40P01', '40001', '55P03']);
async function retrying(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (i >= 3 || !RETRY.has(e.code)) throw e;
      await new Promise(r => setTimeout(r, 60 + Math.random() * 140 * (i + 1)));
    }
  }
}

async function query(text, params) {
  const q = connect();
  if (!ready) {
    ready = retrying(() => q(SETUP));
    ready.catch(() => { ready = null; });
  }
  await ready;
  return retrying(() => q(text, params));
}

module.exports = { query };
