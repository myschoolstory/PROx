import crypto from 'node:crypto';

export function randomId(n = 16) {
  return crypto.randomBytes(n).toString('hex');
}

/**
 * Minimal async KV interface used by OneTimeLinkManager:
 * - get(key) -> Promise<any|null>
 * - set(key, value, ttlMs?) -> Promise<void>
 * - del(key) -> Promise<void>
 */
export function createInMemoryStore() {
  const map = new Map();
  const timeouts = new Map();
  return {
    async get(k) {
      return map.has(k) ? map.get(k) : null;
    },
    async set(k, v, ttlMs) {
      map.set(k, v);
      if (timeouts.has(k)) {
        clearTimeout(timeouts.get(k));
        timeouts.delete(k);
      }
      if (ttlMs && Number.isFinite(ttlMs)) {
        const t = setTimeout(() => {
          map.delete(k);
          timeouts.delete(k);
        }, ttlMs);
        timeouts.set(k, t);
      }
    },
    async del(k) {
      map.delete(k);
      if (timeouts.has(k)) {
        clearTimeout(timeouts.get(k));
        timeouts.delete(k);
      }
    },
  };
}

export class OneTimeLinkManager {
  constructor({ store, ttlMs = 10 * 60 * 1000, maxUses = 1, secret } = {}) {
    if (!store) throw new Error('OneTimeLinkManager: store is required');
    this.store = store;
    this.ttlMs = ttlMs;
    this.maxUses = maxUses;
    this.secret = secret || randomId(32);
  }

  async issue(payload) {
    const token = this.signPayload({ id: randomId(12), createdAt: Date.now() });
    await this.store.set(`otl:${token}`, { payload, uses: 0 }, this.ttlMs);
    return token;
  }

  async peek(token) {
    const record = await this.store.get(`otl:${token}`);
    if (!record) return null;
    return record.payload || null;
  }

  async consume(token) {
    const record = await this.store.get(`otl:${token}`);
    if (!record) return null;
    record.uses = (record.uses || 0) + 1;
    if (record.uses >= this.maxUses) {
      await this.store.del(`otl:${token}`);
    } else {
      await this.store.set(`otl:${token}`, record, this.ttlMs);
    }
    return record.payload || null;
  }

  signPayload(obj) {
    const data = JSON.stringify(obj);
    const h = crypto.createHmac('sha256', this.secret);
    h.update(data);
    const sig = h.digest('hex');
    return Buffer.from(`${data}.${sig}`).toString('base64url');
  }
}