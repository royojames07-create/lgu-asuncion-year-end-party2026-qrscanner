// Opens a gate session. A blank PIN gives scanner access; the admin PIN also unlocks guest management.
const { pinOk, send, handler } = require('../lib/core');

module.exports = handler(async (req, res) => {
  const given = String(req.headers['x-admin-pin'] || '');
  if (!given) return send(res, 200, { gate: true, admin: false });
  if (!pinOk(req)) return send(res, 401, { error: 'bad_pin' });
  send(res, 200, { gate: true, admin: true });
});
