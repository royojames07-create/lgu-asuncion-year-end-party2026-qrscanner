// Logic test against the in-memory sheet: node scripts/test.js
process.env.MOCK_SHEETS = '1';
const assert = require('assert');
const core = require('../lib/core');
(async () => {
  const made = await core.addGuests([{ name: 'Delia P. Gesultura', office: 'Asuncion MPS', category: 'Partner agency head' }, { name: 'Brando Agduma', office: 'Asuncion Fire Station' }]);
  assert.equal(made[0].passId, '0001');
  assert.match(made[0].code, /^ASN26-0001-[A-Z2-9]{10}$/);
  let r = await core.scan(made[0].code, 'Main Gate');
  assert.equal(r.status, 'admitted'); assert.equal(r.guest.name, 'Delia P. Gesultura');
  r = await core.scan(made[0].code.toLowerCase(), 'Side Gate');
  assert.equal(r.status, 'duplicate'); assert.equal(r.first.gate, 'Main Gate'); assert.equal(r.attempts, 2);
  r = await core.scan(made[0].code.slice(0, -1) + (made[0].code.endsWith('A') ? 'B' : 'A'), 'Main Gate');
  assert.equal(r.status, 'invalid'); assert.equal(r.reason, 'bad_signature');
  r = await core.scan('https://example.com', 'Main Gate');
  assert.equal(r.status, 'invalid'); assert.equal(r.reason, 'not_lgu_pass');
  r = await core.scan(core.codeFor('0099'), 'Main Gate');
  assert.equal(r.status, 'invalid'); assert.equal(r.reason, 'not_on_list');
  const s = await core.summary();
  assert.deepEqual([s.totalGuests, s.admitted, s.duplicates, s.invalid], [2, 1, 1, 3]);
  console.log('all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
