const { scan, send, readBody, handler } = require('../lib/core');

module.exports = handler(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  const body = await readBody(req);
  if (!body.code) return send(res, 400, { error: 'missing_code' });
  send(res, 200, await scan(body.code, body.gate, { scanId: body.scanId, at: body.at }));
});
