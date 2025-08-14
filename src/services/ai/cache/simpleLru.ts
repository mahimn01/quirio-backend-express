// Lightweight in-memory LRU cache with optional TTL
// Optimized for small value sizes (like document content strings)

export interface LruOptions {
  maxEntries?: number; // maximum number of entries to keep
  ttlMs?: number;      // time-to-live per entry in milliseconds (optional)
}

interface Entry<V> {
  key: string;
  value: V;
  ts: number; // last access timestamp
  expiresAt?: number;
}

export default class SimpleLRU<V> {
  private map: Map<string, Entry<V>> = new Map();
  private maxEntries: number;
  private ttlMs?: number;

  constructor(options: LruOptions = {}) {
    this.maxEntries = options.maxEntries ?? 100;
    this.ttlMs = options.ttlMs;
  }

  private isExpired(e: Entry<V>): boolean {
    if (e.expiresAt === undefined) return false;
    return Date.now() > e.expiresAt;
  }

  get(key: string): V | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (this.isExpired(e)) {
      this.map.delete(key);
      return undefined;
    }
    // refresh LRU ordering by re-inserting
    e.ts = Date.now();
    this.map.delete(key);
    this.map.set(key, e);
    return e.value;
    }

  set(key: string, value: V): void {
    const now = Date.now();
    const entry: Entry<V> = { key, value, ts: now };
    if (this.ttlMs && this.ttlMs > 0) {
      entry.expiresAt = now + this.ttlMs;
    }
    if (this.map.has(key)) {
      this.map.delete(key);
    }
    this.map.set(key, entry);
    this.evictIfNeeded();
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  private evictIfNeeded(): void {
    if (this.map.size <= this.maxEntries) return;
    // Evict least-recently used (oldest ts)
    // Map preserves insertion order; since we re-insert on access, the first is LRU
    const firstKey = this.map.keys().next().value;
    if (firstKey) {
      this.map.delete(firstKey);
    }
  }
}

