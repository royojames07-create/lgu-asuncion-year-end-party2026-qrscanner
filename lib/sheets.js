// Google Sheets data layer.
// Spreadsheet tabs (created automatically on first use):
//   Guests: PassID | Name | Office | Category | QR Code | Created At
//   Scans:  Timestamp | PassID | Name | Office | Gate | Result | ScanID
//
// Set MOCK_SHEETS=1 to use an in-memory store (local testing only).

const { JWT } = require('google-auth-library');

const GUEST_HEADERS = ['PassID', 'Name', 'Office', 'Category', 'QR Code', 'Created At'];
const SCAN_HEADERS = ['Timestamp', 'PassID', 'Name', 'Office', 'Gate', 'Result', 'ScanID'];
const API = 'https://sheets.googleapis.com/v4/spreadsheets';

let client;
let tabsReady = false;

function sheetId() {
  const id = process.env.GOOGLE_SHEET_ID;
  if (!id) throw new Error('GOOGLE_SHEET_ID is not set');
  return id;
}

function getClient() {
  if (client) return client;
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  let key = process.env.GOOGLE_PRIVATE_KEY;
  if (!email || !key) throw new Error('Google service account credentials are not set');
  key = key.replace(/\\n/g, '\n');
  client = new JWT({ email, key, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  return client;
}

async function call(path, opts = {}) {
  const url = `${API}/${sheetId()}${path}`;
  const res = await getClient().request({ url, method: opts.method || 'GET', data: opts.body });
  return res.data;
}

async function ensureTabs() {
  if (tabsReady) return;
  const meta = await call('?fields=sheets.properties.title');
  const titles = meta.sheets.map(s => s.properties.title);
  const add = ['Guests', 'Scans'].filter(t => !titles.includes(t));
  if (add.length) {
    await call(':batchUpdate', {
      method: 'POST',
      body: { requests: add.map(title => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } })) }
    });
  }
  for (const [tab, headers] of [['Guests', GUEST_HEADERS], ['Scans', SCAN_HEADERS]]) {
    const r = await call(`/values/${tab}!A1:G1`);
    if (!r.values || !r.values.length) {
      await call(`/values/${tab}!A1?valueInputOption=RAW`, { method: 'PUT', body: { values: [headers] } });
    }
  }
  tabsReady = true;
}

async function readRows(tab) {
  await ensureTabs();
  const r = await call(`/values/${tab}!A2:G?majorDimension=ROWS`);
  return r.values || [];
}

async function appendRows(tab, rows) {
  await ensureTabs();
  const r = await call(`/values/${tab}!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: 'POST',
    body: { values: rows }
  });
  return r.updates && r.updates.updatedRange; // e.g. "Scans!A12:G12"
}

async function updateCell(range, value) {
  await call(`/values/${encodeURIComponent(range)}?valueInputOption=RAW`, { method: 'PUT', body: { values: [[value]] } });
}

// ---------- in-memory mock for local testing ----------
const mem = { Guests: [], Scans: [] };
const mock = {
  async readRows(tab) { return mem[tab].map(r => r.slice()); },
  async appendRows(tab, rows) {
    const start = mem[tab].length + 2;
    rows.forEach(r => mem[tab].push(r.slice()));
    return `${tab}!A${start}:G${start + rows.length - 1}`;
  },
  async updateCell(range, value) {
    const m = /^(\w+)!([A-Z])(\d+)$/.exec(range);
    mem[m[1]][Number(m[3]) - 2][m[2].charCodeAt(0) - 65] = value;
  }
};

const real = { readRows, appendRows, updateCell };
module.exports = process.env.MOCK_SHEETS === '1' ? mock : real;
