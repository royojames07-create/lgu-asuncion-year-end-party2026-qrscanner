const { summary, clearLog, allScans, pinOk, send, readBody, handler } = require('../lib/core');

module.exports = handler(async (req, res) => {
  if (req.method === 'POST') {
    // Clearing the log needs the admin PIN; viewing it does not.
    if (!pinOk(req)) return send(res, 401, { error: 'bad_pin' });
    const body = await readBody(req);
    if (body.action !== 'clear') return send(res, 400, { error: 'unknown_action' });
    return send(res, 200, { cleared: await clearLog() });
  }
  const url = new URL(req.url, 'http://x');
  if (url.searchParams.get('all') === '1') return send(res, 200, { scans: await allScans() });
  send(res, 200, await summary());
});
