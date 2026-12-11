// Local dev server (`npm run dev`): serves public/ and routes
// /.netlify/functions/* to the real Netlify Function handlers, so the
// site can be tested end-to-end without the Netlify CLI.
// Data is kept in <project>/.local-data (git-ignored).
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pub = path.join(root, 'public');
process.env.SOLA_DATA_DIR = process.env.SOLA_DATA_DIR || path.join(root, '.local-data');

const api = require(path.join(root, 'netlify/functions/api.js'));
const photo = require(path.join(root, 'netlify/functions/photo.js'));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.webp': 'image/webp',
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    // /actions is the preview frontend's endpoint (rewritten to the api
    // function by netlify.toml in production).
    if (url.pathname === '/actions' || url.pathname.startsWith('/.netlify/functions/')) {
      const name = url.pathname === '/actions' ? 'api' : url.pathname.split('/').pop();
      const handler = name === 'api' ? api.handler : name === 'photo' ? photo.handler : null;
      if (!handler) { res.writeHead(404); return res.end('function not found'); }
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        const event = {
          httpMethod: req.method,
          queryStringParameters: Object.fromEntries(url.searchParams.entries()),
          headers: req.headers,
          body: body || null,
          isBase64Encoded: false,
        };
        const out = await handler(event, {});
        const headers = { ...(out.headers || {}) };
        const payload = out.isBase64Encoded ? Buffer.from(out.body || '', 'base64') : out.body;
        res.writeHead(out.statusCode || 200, headers);
        res.end(payload);
      });
      return;
    }
    let file = path.join(pub, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
    if (!file.startsWith(pub)) { res.writeHead(403); return res.end('forbidden'); }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(pub, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e);
    res.writeHead(500);
    res.end('server error');
  }
});

const port = Number(process.env.PORT) || 8888;
server.listen(port, () => {
  console.log(`Sola Amithirigala (local) at http://localhost:${port}`);
  console.log(`Data dir: ${process.env.SOLA_DATA_DIR}`);
});
