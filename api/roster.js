// Guest roster for offline scanning on gate phones (no QR codes in it, only one-way hashes).
const { roster, send, handler } = require('../lib/core');

module.exports = handler(async (req, res) => {
  send(res, 200, await roster());
});
