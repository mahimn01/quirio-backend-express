import logger from './logger';

interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: any): Promise<'OK' | null>;
  del(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  pExpire?(key: string, ttlMs: number): Promise<number>;
  pexpire?(key: string, ttlMs: number): Promise<number>;
}

let redis: RedisLike | null = null;

async function init(): Promise<void> {
  if (redis) return;
  const url = process.env.REDIS_URL || process.env.REDIS_CONNECTION_STRING;
  if (!url) {
    logger.info('[Redis] No REDIS_URL configured. Falling back to in-memory.');
    return;
  }
  try {
    // Lazy import to avoid hard dependency if not configured
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createClient } = require('redis');
    const client = createClient({ url });
    client.on('error', (err: any) => logger.error('[Redis] Client error:', err));
    await client.connect();
    redis = client as RedisLike;
    logger.info('[Redis] Connected successfully.');
  } catch (err) {
    logger.warn('[Redis] Failed to connect. Falling back to in-memory:', err);
  }
}

// In-memory fallback
const memStore = new Map<string, { v: string; exp?: number }>();

function memGet(key: string): string | null {
  const rec = memStore.get(key);
  if (!rec) return null;
  if (rec.exp && rec.exp < Date.now()) {
    memStore.delete(key);
    return null;
  }
  return rec.v;
}

function memSet(key: string, value: string, ttlSec?: number): 'OK' {
  const exp = ttlSec ? Date.now() + ttlSec * 1000 : undefined;
  memStore.set(key, { v: value, exp });
  return 'OK';
}

function memDel(key: string): number {
  return memStore.delete(key) ? 1 : 0;
}

const memCounters = new Map<string, number>();

export const redisClient = {
  async get(key: string): Promise<string | null> {
    await init();
    if (redis) return redis.get(key);
    return Promise.resolve(memGet(key));
  },
  async set(key: string, value: string, ttlSec?: number): Promise<'OK' | null> {
    await init();
    if (redis) {
      if (ttlSec) {
        return (redis as any).set(key, value, { EX: ttlSec });
      }
      return redis.set(key, value);
    }
    return Promise.resolve(memSet(key, value, ttlSec));
  },
  async del(key: string): Promise<number> {
    await init();
    if (redis) return redis.del(key);
    return Promise.resolve(memDel(key));
  },
  async incr(key: string): Promise<number> {
    await init();
    if (redis && (redis as any).incr) return (redis as any).incr(key);
    const v = (memCounters.get(key) || 0) + 1;
    memCounters.set(key, v);
    return Promise.resolve(v);
  },
  async decr(key: string): Promise<number> {
    await init();
    if (redis && (redis as any).decr) return (redis as any).decr(key);
    const v = (memCounters.get(key) || 0) - 1;
    memCounters.set(key, v);
    return Promise.resolve(v);
  },
  async pexpire(key: string, ttlMs: number): Promise<number> {
    await init();
    if (redis && ((redis as any).pexpire || (redis as any).pExpire)) {
      const fn = (redis as any).pexpire || (redis as any).pExpire;
      return fn.call(redis, key, ttlMs);
    }
    // emulate by converting to seconds on mem store
    const v = memGet(key);
    if (v != null) memSet(key, v, Math.ceil(ttlMs / 1000));
    return Promise.resolve(1);
  },
};

export default redisClient;
