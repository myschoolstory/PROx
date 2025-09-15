import { URL } from 'node:url';
import { createProxy } from './proxyCore.js';
import { OneTimeLinkManager, createInMemoryStore, randomId } from '../security/oneTimeLink.js';

/**
 * createExpressMiddleware
 * Returns an object containing:
 *  - proxy: Express middleware for proxying requests (mount at /proxy)
 *  - oneTimeLink: Express middleware to create one-time proxied links (POST)
 *  - consumeToken: Express middleware to consume a token and establish a session, then redirect
 */
export function createExpressMiddleware(options = {}) {
  const {
    upstreamBase,
    rewriteHtml = true,
    agent,
    onLog,
    basePath = '/proxy',
    oneTime = {},
  } = options;

  if (!upstreamBase) {
    throw new Error('createExpressMiddleware: "upstreamBase" is required');
  }

  const log = (...args) => onLog && onLog(...args);

  const proxy = createProxy({ upstreamBase, rewriteHtml, agent, onLog });

  const {
    store = createInMemoryStore(),
    ttlMs = 10 * 60 * 1000, // 10 minutes
    maxUses = 1,
    secret = undefined,
    sessionRequired = false,
    sessionCookieName = 'mp_sid',
  } = oneTime;

  const otl = new OneTimeLinkManager({ store, ttlMs, maxUses, secret });

  // Express-style proxy middleware
  const proxyMiddleware = async (req, res, next) => {
    try {
      const base = req.baseUrl || basePath;
      // Enforce session if configured
      if (sessionRequired) {
        const cookies = parseCookieHeader(req.headers.cookie || '');
        const sid = cookies[sessionCookieName];
        if (!sid || !(await isValidSession(store, sid))) {
          res.statusCode = 401;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: 'Missing or invalid session; obtain a one-time link first.' }));
          return;
        }
      }

      // Provide per-request proxied URL builder for HTML/CSS rewriting
      req._buildProxiedUrl = (absUrl) => `${base}?url=${encodeURIComponent(absUrl)}`;

      // Compute target URL from query param
      const { target, err } = extractTargetFromProxyUrl(req.url, base);
      if (err) {
        res.statusCode = 400;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: err }));
        return;
      }
      req.url = target;
      await proxy.handle(req, res);
    } catch (err) {
      log('proxy error', err);
      next(err);
    }
  };

  // POST /one-time-link  { url: "https://example.com/page" }
  // Returns { link: "/proxy/consume?token=..." }
  const oneTimeLinkMiddleware = async (req, res, next) => {
    try {
      const body = await getBody(req);
      const { url } = JSON.parse(body || '{}');
      if (!url) {
        res.statusCode = 400;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: 'Missing "url"' }));
        return;
      }
      const token = await otl.issue({ url });
      const link = `${req.baseUrl || basePath}/consume?token=${encodeURIComponent(token)}`;
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ link, token }));
    } catch (err) {
      next(err);
    }
  };

  // GET /consume?token=...
  // Consumes token, establishes a short-lived session cookie, and redirects to /proxy?url=...
  const consumeTokenMiddleware = async (req, res, next) => {
    try {
      const urlObj = new URL((req.baseUrl || '') + req.url, 'http://placeholder');
      const token = urlObj.searchParams.get('token') || req.headers['x-onetime-token'];
      if (!token) {
        res.statusCode = 401;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: 'Missing token' }));
        return;
      }
      const payload = await otl.consume(token);
      if (!payload || !payload.url) {
        res.statusCode = 403;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: 'Invalid or expired token' }));
        return;
      }
      const sid = await createSession(store, oneTime.ttlMs || ttlMs);
      const cookie = serializeCookie(sessionCookieName, sid, {
        httpOnly: true,
        sameSite: 'Lax',
        path: req.baseUrl || basePath,
        maxAge: Math.floor((oneTime.ttlMs || ttlMs) / 1000),
        secure: isHttps(req),
      });
      res.statusCode = 302;
      res.setHeader('Set-Cookie', cookie);
      const base = req.baseUrl || basePath;
      const redirectTo = `${base}?url=${encodeURIComponent(payload.url)}`;
      res.setHeader('Location', redirectTo);
      res.end(`Redirecting to ${redirectTo}`);
    } catch (err) {
      next(err);
    }
  };

  return {
    proxy: proxyMiddleware,
    oneTimeLink: oneTimeLinkMiddleware,
    consumeToken: consumeTokenMiddleware,
    otl,
  };
}

/**
 * createNodeHandler
 * Returns a Node-compatible request handler function (req, res)
 * If oneTime.enabled is true, the handler accepts:
 *  - First access with ?token=... (consumes token, sets session cookie, proxies)
 *  - Subsequent accesses with ?url=... and valid session cookie
 */
export function createNodeHandler(options = {}) {
  const {
    upstreamBase,
    rewriteHtml = true,
    agent,
    onLog,
    oneTime = {},
    basePath = '/proxy',
  } = options;
  if (!upstreamBase) throw new Error('createNodeHandler: "upstreamBase" is required');

  const log = (...args) => onLog && onLog(...args);
  const proxy = createProxy({ upstreamBase, rewriteHtml, agent, onLog });

  const {
    enabled = false,
    store = createInMemoryStore(),
    ttlMs = 10 * 60 * 1000,
    maxUses = 1,
    secret,
    sessionCookieName = 'mp_sid',
  } = oneTime;

  const otl = new OneTimeLinkManager({ store, ttlMs, maxUses, secret });

  const handler = async (req, res) => {
    try {
      if (!req.url?.startsWith(basePath)) return notFound(res);

      // Provide proxied URL builder for HTML/CSS rewriting
      req._buildProxiedUrl = (absUrl) => `${basePath}?url=${encodeURIComponent(absUrl)}`;

      const urlObj = new URL(req.url, 'http://placeholder');
      const token = urlObj.searchParams.get('token') || req.headers['x-onetime-token'];
      const urlParam = urlObj.searchParams.get('url');

      if (enabled && token) {
        const payload = await otl.consume(token);
        if (!payload?.url) return forbidden(res, 'Invalid or expired token');

        // establish session
        const sid = await createSession(store, ttlMs);
        const cookie = serializeCookie(sessionCookieName, sid, {
          httpOnly: true,
          sameSite: 'Lax',
          path: basePath,
          maxAge: Math.floor(ttlMs / 1000),
          secure: isHttps(req),
        });
        res.setHeader('Set-Cookie', cookie);

        // rewrite target URL onto the request
        req.url = payload.url;
        await proxy.handle(req, res);
        return;
      }

      if (enabled && urlParam) {
        const cookies = parseCookieHeader(req.headers.cookie || '');
        const sid = cookies[sessionCookieName];
        if (!sid || !(await isValidSession(store, sid))) {
          return unauthorized(res, 'Missing or invalid session; obtain a one-time link first.');
        }
        req.url = urlParam;
        await proxy.handle(req, res);
        return;
      }

      if (!enabled) {
        if (!urlParam) return badRequest(res, 'Missing "url" param');
        req.url = urlParam;
        await proxy.handle(req, res);
        return;
      }

      // enabled but neither token nor url present
      return unauthorized(res, 'Missing token or url');
    } catch (err) {
      log('proxy handler error', err);
      internalError(res, 'Proxy error');
    }
  };

  return Object.assign(handler, { otl });
}

/**
 * createModernProxy
 * Convenience helper exposing both integrations.
 */
export function createModernProxy(options) {
  return {
    express: createExpressMiddleware(options),
    node: createNodeHandler(options),
  };
}

/* Internal helpers */

function notFound(res) {
  res.statusCode = 404;
  res.end('Not found');
}
function badRequest(res, msg) {
  res.statusCode = 400;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: msg }));
}
function unauthorized(res, msg) {
  res.statusCode = 401;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: msg }));
}
function forbidden(res, msg) {
  res.statusCode = 403;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: msg }));
}
function internalError(res, msg) {
  res.statusCode = 500;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: msg }));
}

function extractTargetFromProxyUrl(original, basePath) {
  try {
    const index = original.indexOf(basePath);
    const after = index >= 0 ? original.slice(index + basePath.length) : original;
    const u = new URL(after, 'http://placeholder');
    const target = u.searchParams.get('url');
    if (!target) return { err: 'Missing "url" param' };
    return { target };
  } catch (e) {
    return { err: 'Malformed proxy URL' };
  }
}

async function getBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => (data += chunk));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function parseCookieHeader(header) {
  const out = {};
  if (!header) return out;
  const parts = header.split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    const v = rest.join('=');
    if (k) out[k] = decodeURIComponent(v || '');
  }
  return out;
}

function serializeCookie(name, value, opts = {}) {
  const segments = [`${name}=${encodeURIComponent(value)}`];
  if (opts.maxAge != null) segments.push(`Max-Age=${opts.maxAge}`);
  if (opts.domain) segments.push(`Domain=${opts.domain}`);
  if (opts.path) segments.push(`Path=${opts.path}`);
  if (opts.secure) segments.push('Secure');
  if (opts.httpOnly) segments.push('HttpOnly');
  if (opts.sameSite) segments.push(`SameSite=${opts.sameSite}`);
  return segments.join('; ');
}

async function createSession(store, ttlMs) {
  const sid = randomId(24);
  await store.set(`sid:${sid}`, { active: true }, ttlMs);
  return sid;
}

async function isValidSession(store, sid) {
  const v = await store.get(`sid:${sid}`);
  return !!(v && v.active);
}

function isHttps(req) {
  const xfwd = (req.headers['x-forwarded-proto'] || '').toString().toLowerCase();
  return xfwd.includes('https');
}