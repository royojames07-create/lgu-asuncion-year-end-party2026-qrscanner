const { summary, send, handler } = require('../lib/core');

module.exports = handler(async (req, res) => {
  send(res, 200, await summary());
});
