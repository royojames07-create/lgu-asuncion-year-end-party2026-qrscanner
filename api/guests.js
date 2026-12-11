const { listGuests, addGuests, summary, pinOk, send, readBody, handler } = require('../lib/core');

module.exports = handler(async (req, res) => {
  if (!pinOk(req, 'admin')) return send(res, 401, { error: 'bad_pin' });

  if (req.method === 'GET') {
    const [guests, s] = await Promise.all([listGuests(true), summary()]);
    const a = s.admissions;
    return send(res, 200, { guests: guests.map(g => ({ ...g, admittedAt: a[g.passId] ? a[g.passId].at : '', gate: a[g.passId] ? a[g.passId].gate : '' })) });
  }

  if (req.method === 'POST') {
    const body = await readBody(req);
    const list = Array.isArray(body.guests) ? body.guests.slice(0, 500) : [];
    if (!list.length) return send(res, 400, { error: 'no_guests' });
    return send(res, 200, { created: await addGuests(list) });
  }

  send(res, 405, { error: 'method_not_allowed' });
});
