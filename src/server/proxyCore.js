import { URL } from 'node:url';
import http from 'node:http';
import https from 'node:https';
import { rewriteHtmlDocument } from './rewrite/html.js';
import { rewriteCss } from './rewrite/css.js';

/**
 * Core proxy implementation. Designed for speed and simplicity.
 * - Streams non-HTML/CSS responses
 * - Rewrites HTML and CSS assets to keep navigation within the proxy
 * - Preserves headers while normalizing hop-by-hop headers
 */
export function createProxy({ upstreamBase, rewriteHtml = true, agent, onLog }) {
  const baseUrl = new URL(upstreamBase);
  const httpAgent = agent?.http || new http.Agent({ keepAlive: true, maxSockets: 128 });
  const httpsAgent = agent?.https || new https.Agent({ keepAlive: true, maxSockets: 128 });

  const log = (...args) => onLog && onLog(...args);

  async function handle(req, res) {
    // req.url is expected to be an absolute URL to upstream at this point
    const targetUrl = new URL(req.url, baseUrl);

    const isTLS = targetUrl.protocol === 'https:';
    const client = isTLS ? https : http;
    const upstreamHeaders = filterHeaders(req.headers);

    const options = {
      method: req.method,
      headers: upstreamHeaders,
      agent: isTLS ? httpsAgent : httpAgent,
    };

    const upstreamReq = client.request(targetUrl, options, (upstreamRes) => {
      // copy status and headers
      res.statusCode = upstreamRes.statusCode || 500;
      const headers = sanitizeResponseHeaders(upstreamRes.headers);
      for (const [k, v] of Object.entries(headers)) {
        if (v != null) res.setHeader(k, v);
      }

      const ctype = (upstreamRes.headers['content-type'] || '').toLowerCase();

      if (rewriteHtml && ctype.includes('text/html')) {
        // buffer then rewrite
        bufferStream(upstreamRes)
          .then((buf) => {
            const html = buf.toString('utf8');
            const rewritten = rewriteHtmlDocument(html, targetUrl, req._buildProxiedUrl || ((u) => u.toString()));
            const body = Buffer.from(rewritten, 'utf8');
            res.setHeader('content-length', Buffer.byteLength(body));
            res.end(body);
          })
          .catch((err) => {
            log('html rewrite error', err);
            res.end(); // already have headers
          });
      } else if (rewriteHtml && ctype.includes('text/css')) {
        bufferStream(upstreamRes)
          .then((buf) => {
            const css = buf.toString('utf8');
            const rewritten = rewriteCss(css, targetUrl, req._buildProxiedUrl || ((u) => u.toString()));
            const body = Buffer.from(rewritten, 'utf8');
            res.setHeader('content-length', Buffer.byteLength(body));
            res.end(body);
          })
          .catch((err) => {
            log('css rewrite error', err);
            res.end();
          });
      } else {
        // stream as-is
        upstreamRes.pipe(res);
      }
    });

    upstreamReq.on('error', (err) => {
      log('upstream request error', err);
      res.statusCode = 502;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: 'Bad gateway' }));
    });

    // forward request body
    if (req.readable) req.pipe(upstreamReq);
    else upstreamReq.end();
  }

  return { handle };
}

/* Helpers */

function filterHeaders(headers) {
  const hopByHop = new Set([
    'connection',
    'proxy-connection',
    'keep-alive',
    'transfer-encoding',
    'upgrade',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailers',
  ]);

  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!hopByHop.has(k.toLowerCase())) out[k] = v;
  }
  return out;
}

function sanitizeResponseHeaders(headers) {
  const out = { ...headers };
  // avoid mismatched encodings after rewrite
  delete out['content-length'];
  delete out['content-security-policy']; // can block rewritten resources
  // CORS: allow embedding by the host app
  out['access-control-allow-origin'] = '*';
  out['access-control-allow-credentials'] = 'false';
  return out;
}

function bufferStream(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}