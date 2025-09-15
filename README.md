# Modern Proxy

A modern, fast, framework-agnostic web proxy framework inspired by Ultraviolet, Rammerhead, and Scramjet.

- Fast streaming proxy core for modern websites
- HTML and CSS rewriting to keep navigation inside the proxy
- One-time link issuance with optional session establishment
- Easy integration for Node HTTP, Express, and most frontend frameworks
- Small and documented API

## Install

```bash
npm install modern-proxy
```

## Quick Start (Node HTTP)

```js
import http from 'node:http';
import { createNodeHandler } from 'modern-proxy';

const handler = createNodeHandler({
  basePath: '/proxy',
  upstreamBase: 'https://', // only used as base for relative URLs
  oneTime: { enabled: false }, // enable to require one-time links
});

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/proxy')) return handler(req, res);
  res.statusCode = 200;
  res.setHeader('content-type', 'text/plain');
  res.end('OK');
});

server.listen(3000, () => console.log('listening on :3000'));
```

Open http://localhost:3000/proxy?url=https%3A%2F%2Fexample.com

## Quick Start (Express)

```js
import express from 'express';
import { createExpressMiddleware } from 'modern-proxy';

const app = express();

const { proxy, oneTimeLink, consumeToken } = createExpressMiddleware({
  basePath: '/proxy',
  upstreamBase: 'https://',
  oneTime: { sessionRequired: true } // require a session created via one-time links
});

app.post('/proxy/one-time-link', oneTimeLink);
app.get('/proxy/consume', consumeToken);
app.use('/proxy', proxy);

app.listen(3000, () => console.log('listening on :3000'));
```

To issue a one-time link:

```js
import { createClient } from 'modern-proxy';
const client = createClient('/proxy');
const { link } = await client.createOneTimeLink('/proxy/one-time-link', 'https://example.com');
// redirect user to `link`
```

## Frontend Integration

This library is framework-agnostic. For any frontend app (React, Next.js, Vue, Svelte, etc.):

- On the server side, mount either `createNodeHandler` at `/proxy` or the Express middlewares.
- On the client side, use `createClient('/proxy')` to build proxied URLs or request one-time links.

Example React component:

```jsx
import React from 'react';
import { createClient } from 'modern-proxy';

const proxy = createClient('/proxy');
export default function Frame({ target }) {
  return <iframe src={proxy.url(target)} style={{ width: '100%', height: 600 }} />;
}
```

## API

- createModernProxy(options)
  - returns `{ express, node }`
- createExpressMiddleware(options)
  - returns `{ proxy, oneTimeLink, consumeToken, otl }`
- createNodeHandler(options)
  - returns `function(req, res)` with `.otl` attached
- OneTimeLinkManager
  - `issue(payload)`, `peek(token)`, `consume(token)`
- createClient(basePath)
  - `{ url(target), createOneTimeLink(endpoint, target) }`

### Options

Common:

- upstreamBase: required; base used to resolve relative upstream URLs
- rewriteHtml: default true; rewrite HTML and CSS assets
- onLog: optional logging hook

One-time link:

- enabled: require token for Node handler
- sessionRequired: for Express middleware; if true, users must visit consume endpoint first
- ttlMs: token/session TTL in ms; default 10 minutes
- maxUses: default 1
- secret: HMAC secret for token signing (auto-generated if omitted)
- sessionCookieName: default mp_sid

### Security Notes

- One-time links are stored in a pluggable async KV store (in-memory by default). For production, use Redis or a similar store.
- Session cookies are HttpOnly and SameSite=Lax by default. Set `secure: true` under TLS/production.

### Performance Notes

- Uses keep-alive agents for HTTP/HTTPS with high maxSockets.
- Streams non-HTML/CSS responses; rewrites only when needed.
- Removes Content-Length/CSP on rewritten documents to avoid mismatch and blocking.

## Development

- Build: `npm run build`
- Test: `npm test`

## License

MIT

