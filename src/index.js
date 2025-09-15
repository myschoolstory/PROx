/**
 * Modern Proxy - A modern, fast, framework-agnostic web proxy framework.
 *
 * Public API:
 * - createModernProxy(options): high-level factory returning framework integrations (Express and Node HTTP)
 * - createExpressMiddleware(options): returns { proxy, oneTimeLink } middleware functions
 * - createNodeHandler(options): returns a Node http/https request handler
 * - OneTimeLinkManager: security utility to create/verify/consume one-time links
 * - createClient(basePath?): lightweight client helpers for building proxied URLs on the frontend
 */
export { createExpressMiddleware, createNodeHandler, createModernProxy } from './server/integrations.js';
export { OneTimeLinkManager, createInMemoryStore } from './security/oneTimeLink.js';
export { createClient } from './client.js';
