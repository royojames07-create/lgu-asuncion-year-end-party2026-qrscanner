// Neon Postgres data layer.
// Tables are created automatically on first use:
//   guests: one row per gate pass
//   scans:  one row per scan attempt. A partial unique index allows only ONE 'ADMITTED' row per pass,
//           so two gates scanning the same pass at the same moment cannot both admit it.
//
// Local testing: set PGLITE=1 to run an in-memory Postgres (no Neon account needed).

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS guests (
     id         SERIAL PRIMARY KEY,
     name       TEXT NOT NULL,
     office     TEXT NOT NULL DEFAULT '',
     category   TEXT NOT NULL DEFAULT 'Guest',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS scans (
     id      BIGSERIAL PRIMARY KEY,
     at      TIMESTAMPTZ NOT NULL DEFAULT now(),
     pass_id TEXT NOT NULL,
     name    TEXT NOT NULL DEFAULT '',
     office  TEXT NOT NULL DEFAULT '',
     gate    TEXT NOT NULL DEFAULT '',
     result  TEXT NOT NULL CHECK (result IN ('ADMITTED', 'ALREADY SCANNED', 'INVALID'))
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS scans_one_admission ON scans (pass_id) WHERE result = 'ADMITTED'`,
  `CREATE INDEX IF NOT EXISTS scans_pass ON scans (pass_id)`,
  // Pass series: bumped by a numbering reset so codes from before the reset stop working.
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `INSERT INTO settings (key, value) VALUES ('series', '0') ON CONFLICT (key) DO NOTHING`,
  // Scan log from before a reset is kept here.
  `CREATE TABLE IF NOT EXISTS scans_archive (series INT NOT NULL, LIKE scans)`
];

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

async function query(text, params) {
  const q = connect();
  if (!ready) {
    ready = (async () => { for (const s of SCHEMA) await q(s); })();
    ready.catch(() => { ready = null; });
  }
  await ready;
  return q(text, params);
}

module.exports = { query };
