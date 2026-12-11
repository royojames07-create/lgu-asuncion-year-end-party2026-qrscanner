// Local preview without Vercel: node scripts/dev.js  (uses an in-memory sheet unless real env vars are set)
if (!process.env.GOOGLE_SHEET_ID) process.env.MOCK_SHEETS = '1';
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'public');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    const name = url.pathname.slice(5).replace(/[^a-z]/g, '');
    const file = path.join(__dirname, '..', 'api', name + '.js');
    if (fs.existsSync(file)) return require(file)(req, res);
  }
  const p = path.join(root, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (!p.startsWith(root) || !fs.existsSync(p)) { res.statusCode = 404; return res.end('Not found'); }
  res.setHeader('Content-Type', types[path.extname(p)] || 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
}).listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
