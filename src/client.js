/**
 * Lightweight client helpers for building proxied URLs on the frontend.
 * Usage:
 *   import { createClient } from 'modern-proxy';
 *   const client = createClient('/proxy');
 *   const url = client.url('https://example.com');
 */
export function createClient(basePath = '/proxy') {
  function url(target) {
    return `${basePath}?url=${encodeURIComponent(target)}`;
  }
  async function createOneTimeLink(endpoint, target) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: target }),
    });
    if (!res.ok) throw new Error(`Failed to create one-time link: ${res.status}`);
    return res.json(); // { link, token }
  }
  return { url, createOneTimeLink };
}