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
  // numbering reset: refused while guests exist
  await assert.rejects(core.resetNumbering(), /Delete every guest/);
  const all = await core.listGuests();
  await core.deleteGuests(all.map(g => g.passId));
  assert.equal(await core.resetNumbering(), 1);
  const fresh = await core.addGuests([{ name: 'Fresh Guest' }]);
  assert.equal(fresh[0].passId, '0001');
  assert.notEqual(fresh[0].code, made[0].code);
  r = await core.scan(made[0].code, 'Main Gate'); // old pass 0001 from before the reset
  assert.equal(r.status, 'invalid'); assert.equal(r.reason, 'bad_signature');
  r = await core.scan(fresh[0].code, 'Main Gate');
  assert.equal(r.status, 'admitted'); assert.equal(r.guest.name, 'Fresh Guest');
  const s2 = await core.summary();
  assert.deepEqual([s2.totalGuests, s2.admitted, s2.invalid], [1, 1, 1]);
  // clearing the log lets the same pass be admitted again, and archives the old rows
  assert.equal(await core.clearLog(), 2);
  const s3 = await core.summary();
  assert.deepEqual([s3.admitted, s3.invalid, s3.recent.length], [0, 0, 0]);
  assert.ok(s3.clearedAt > 0);
  r = await core.scan(fresh[0].code, 'Main Gate');
  assert.equal(r.status, 'admitted');
  assert.equal((await core.allScans()).length, 1);
  // re-sending the same scan (offline sync / retry) returns the first answer and records nothing new
  const g2 = (await core.addGuests([{ name: 'Sync Guest' }]))[0];
  const offlineAt = new Date(Date.now() - 60000).toISOString();
  const a1 = await core.scan(g2.code, 'Gate C', { scanId: 'phone1-abc123', at: offlineAt });
  const a2 = await core.scan(g2.code, 'Gate C', { scanId: 'phone1-abc123', at: offlineAt });
  assert.equal(a1.status, 'admitted'); assert.equal(a2.status, 'admitted'); assert.ok(a2.replay);
  assert.equal(a1.at, offlineAt);
  const a3 = await core.scan(g2.code, 'Gate D', { scanId: 'phone2-xyz789' });
  assert.equal(a3.status, 'duplicate'); assert.equal(a3.first.gate, 'Gate C');
  const ro = await core.roster();
  assert.ok(ro.guests.find(x => x.p === g2.passId).h.length === 24);
  assert.ok(!JSON.stringify(ro).includes(g2.code));
  assert.ok(ro.admitted.includes(g2.passId));
  // editing a guest keeps the QR code; scans and the log show the corrected name
  const ed = await core.updateGuest(g2.passId, { name: 'Sync Guest Corrected', office: 'MHRMO', category: 'LGU employee' });
  assert.equal(ed.code, g2.code); assert.equal(ed.name, 'Sync Guest Corrected');
  const a4 = await core.scan(g2.code, 'Gate E');
  assert.equal(a4.status, 'duplicate'); assert.equal(a4.guest.name, 'Sync Guest Corrected');
  assert.ok((await core.allScans()).filter(x => x.passId === g2.passId).every(x => x.name === 'Sync Guest Corrected' && x.office === 'MHRMO'));
  assert.equal(await core.updateGuest('9999', { name: 'Nobody' }), null);
  await assert.rejects(core.updateGuest(g2.passId, { name: '  ' }), e => e.code === 'no_name');
  console.log('all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
