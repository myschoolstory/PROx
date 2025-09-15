import http from 'node:http';
import { OneTimeLinkManager, createInMemoryStore } from '../src/security/oneTimeLink.js';
import { rewriteCss } from '../src/server/rewrite/css.js';
import { rewriteHtmlDocument } from '../src/server/rewrite/html.js';
import { createNodeHandler } from '../src/server/integrations.js';

test('OneTimeLinkManager issues and consumes tokens', async () => {
  const store = createInMemoryStore();
  const otl = new OneTimeLinkManager({ store, ttlMs: 500, maxUses: 1 });
  const token = await otl.issue({ url: 'https://example.com' });
  expect(typeof token).toBe('string');
  const peek = await otl.peek(token);
  expect(peek).toEqual({ url: 'https://example.com' });
  const consumed = await otl.consume(token);
  expect(consumed).toEqual({ url: 'https://example.com' });
  const consumedAgain = await otl.consume(token);
  expect(consumedAgain).toBeNull();
}, 10000);

test('rewriteHtmlDocument and rewriteCss rewrite asset links', () => {
  const base = new URL('https://example.com/base/');
  const build = (u) => `/proxy?url=${encodeURIComponent(u)}`;

  const html = `
    <a href="/path">Link</a>
    <img src="img.png" />
    <link rel="stylesheet" href="/style.css" />
    <script src="/app.js"></script>
    <form action="/submit"></form>
    <meta http-equiv="refresh" content="0;url=/redirect">
  `;
  const rewrittenHtml = rewriteHtmlDocument(html, base, build);
  expect(rewrittenHtml).toContain('/proxy?url=' + encodeURIComponent('https://example.com/path'));
  expect(rewrittenHtml).toContain('/proxy?url=' + encodeURIComponent('https://example.com/base/img.png'));
  expect(rewrittenHtml).toContain('/proxy?url=' + encodeURIComponent('https://example.com/style.css'));
  expect(rewrittenHtml).toContain('/proxy?url=' + encodeURIComponent('https://example.com/app.js'));
  expect(rewrittenHtml).toContain('/proxy?url=' + encodeURIComponent('https://example.com/submit'));
  expect(rewrittenHtml).toContain('content="0;url=' + `/proxy?url=${encodeURIComponent('https://example.com/redirect')}` + '"');

  const css = `
    .bg { background-image: url('../img/bg.png'); }
    @import "/fonts.css";
  `;
  const rewrittenCss = rewriteCss(css, base, build);
  expect(rewrittenCss).toContain(`/proxy?url=${encodeURIComponent('https://example.com/img/bg.png')}`);
  expect(rewrittenCss).toContain(`/proxy?url=${encodeURIComponent('https://example.com/fonts.css')}`);
});

test('Node handler proxies and rewrites HTML', async () => {
  // Set up upstream server
  const upstream = await startServer((req, res) => {
    if (req.url === '/page') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<html><head><link rel="stylesheet" href="/style.css"></head><body><a href="/next">Next</a></body></html>`);
    } else if (req.url === '/style.css') {
      res.setHeader('content-type', 'text/css');
      res.end(`a { background: url('/img.png'); }`);
    } else if (req.url === '/img.png') {
      res.setHeader('content-type', 'image/png');
      res.end(Buffer.from([0x89, 0x50, 0x4E, 0x47])); // png header
    } else if (req.url === '/next') {
      res.setHeader('content-type', 'text/plain');
      res.end('ok');
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });

  const handler = createNodeHandler({
    basePath: '/proxy',
    upstreamBase: `http://localhost:${upstream.port}`,
    oneTime: { enabled: false },
  });

  const proxy = await startServer((req, res) => handler(req, res));

  const pageRes = await fetch(`http://localhost:${proxy.port}/proxy?url=${encodeURIComponent(`http://localhost:${upstream.port}/page`)}`);
  expect(pageRes.status).toBe(200);
  const html = await pageRes.text();
  expect(html).toContain(`/proxy?url=${encodeURIComponent(`http://localhost:${upstream.port}/style.css`)}`);
  expect(html).toContain(`/proxy?url=${encodeURIComponent(`http://localhost:${upstream.port}/next`)}`);

  // cleanup
  upstream.server.close();
  proxy.server.close();
}, 15000);

async function startServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.listen(0, () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
    server.on('error', reject);
  });
}
