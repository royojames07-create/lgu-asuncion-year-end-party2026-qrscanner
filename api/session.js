// Checks a PIN and reports which role it unlocks.
const { pinOk, send, handler } = require('../lib/core');

module.exports = handler(async (req, res) => {
  const gate = pinOk(req, 'gate');
  const admin = pinOk(req, 'admin');
  if (!gate && !admin) return send(res, 401, { error: 'bad_pin' });
  send(res, 200, { gate: gate || admin, admin });
});
