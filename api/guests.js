const { listGuests, addGuests, updateGuest, deleteGuests, resetNumbering, summary, pinOk, send, readBody, handler } = require('../lib/core');

const MAX = 1000; // guests per upload

module.exports = handler(async (req, res) => {
  if (!pinOk(req)) return send(res, 401, { error: 'bad_pin' });

  if (req.method === 'GET') {
    const [guests, s] = await Promise.all([listGuests(true), summary()]);
    const a = s.admissions;
    return send(res, 200, { guests: guests.map(g => ({ ...g, admittedAt: a[g.passId] ? a[g.passId].at : '', gate: a[g.passId] ? a[g.passId].gate : '' })) });
  }

  if (req.method === 'POST') {
    const body = await readBody(req);
    if (body.action === 'reset_numbering') {
      try { return send(res, 200, { series: await resetNumbering() }); }
      catch (e) { if (e.code === 'guests_exist') return send(res, 409, { error: 'guests_exist', message: e.message }); throw e; }
    }
    const list = Array.isArray(body.guests) ? body.guests.slice(0, MAX) : [];
    if (!list.length) return send(res, 400, { error: 'no_guests' });
    if (body.guests.length > MAX) return send(res, 413, { error: 'too_many', message: `Upload at most ${MAX} guests at a time.` });
    return send(res, 200, { created: await addGuests(list) });
  }

  if (req.method === 'PATCH') {
    const body = await readBody(req);
    try {
      const guest = await updateGuest(body.passId, body);
      return guest ? send(res, 200, { guest }) : send(res, 404, { error: 'not_found', message: 'That guest is no longer on the list.' });
    } catch (e) { if (e.code === 'no_name') return send(res, 400, { error: 'no_name', message: e.message }); throw e; }
  }

  if (req.method === 'DELETE') {
    const body = await readBody(req);
    const ids = Array.isArray(body.passIds) ? body.passIds.slice(0, 5000) : [];
    if (!ids.length) return send(res, 400, { error: 'no_guests' });
    return send(res, 200, { deleted: await deleteGuests(ids) });
  }

  send(res, 405, { error: 'method_not_allowed' });
});
