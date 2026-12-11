// Logic test against the in-memory sheet: node scripts/test.js
process.env.PGLITE = '1';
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
  // two gates scanning the same pass at the same instant: exactly one admission
  const both = await Promise.all([core.scan(made[1].code, 'Gate A'), core.scan(made[1].code, 'Gate B')]);
  assert.deepEqual(both.map(r => r.status).sort(), ['admitted', 'duplicate']);
  const s = await core.summary();
  assert.deepEqual([s.totalGuests, s.admitted, s.duplicates, s.invalid], [2, 2, 2, 3]);
  // deleting a guest makes their pass read as not on the list; numbers are not reused
  assert.equal(await core.deleteGuests([made[1].passId]), 1);
  r = await core.scan(made[1].code, 'Main Gate');
  assert.equal(r.reason, 'not_on_list');
  const again = await core.addGuests([{ name: 'New Guest' }]);
  assert.equal(again[0].passId, '0003');
  console.log('all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
