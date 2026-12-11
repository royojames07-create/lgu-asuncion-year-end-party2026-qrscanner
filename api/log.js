const { summary, pinOk, send, handler } = require('../lib/core');

module.exports = handler(async (req, res) => {
  if (!pinOk(req, 'gate') && !pinOk(req, 'admin')) return send(res, 401, { error: 'bad_pin' });
  send(res, 200, await summary());
});
