/**
 * Simple TypeScript LRU cache with optional TTL per entry.
 * Optimized for small object counts (< a few thousand) with O(1) get/set.
 */
export interface LRUOptions {
  max: number; // max items
  ttlMs?: number; // global TTL
}

interface Node<K, V> {
  k: K;
  v: V;
  prev: Node<K, V> | null;
  next: Node<K, V> | null;
  ts: number; // timestamp for ttl
}

export class LRUCache<K, V> {
  private max: number;
  private ttlMs: number | undefined;
  private map = new Map<K, Node<K, V>>();
  private head: Node<K, V> | null = null;
  private tail: Node<K, V> | null = null;

  constructor(opts: LRUOptions) {
    this.max = opts.max;
    this.ttlMs = opts.ttlMs;
  }

  get size() { return this.map.size; }

  private removeNode(n: Node<K, V>) {
    if (n.prev) n.prev.next = n.next; else this.head = n.next;
    if (n.next) n.next.prev = n.prev; else this.tail = n.prev;
    n.prev = n.next = null;
  }

  private addToFront(n: Node<K, V>) {
    n.next = this.head;
    n.prev = null;
    if (this.head) this.head.prev = n;
    this.head = n;
    if (!this.tail) this.tail = n;
  }

  private isExpired(n: Node<K, V>): boolean {
    return this.ttlMs !== undefined && (Date.now() - n.ts) > this.ttlMs;
  }

  get(key: K): V | undefined {
    const node = this.map.get(key);
    if (!node) return undefined;
    if (this.isExpired(node)) {
      this.delete(key);
      return undefined;
    }
    // move to front
    this.removeNode(node);
    this.addToFront(node);
    return node.v;
  }

  set(key: K, value: V) {
    let node = this.map.get(key);
    if (node) {
      node.v = value;
      node.ts = Date.now();
      this.removeNode(node);
      this.addToFront(node);
      return;
    }
    node = { k: key, v: value, prev: null, next: null, ts: Date.now() };
    this.map.set(key, node);
    this.addToFront(node);
    if (this.map.size > this.max) this.evict();
  }

  private evict() {
    if (!this.tail) return;
    const toRemove = this.tail;
    this.delete(toRemove.k);
  }

  delete(key: K) {
    const node = this.map.get(key);
    if (!node) return;
    this.removeNode(node);
    this.map.delete(key);
  }

  clear() {
    this.map.clear();
    this.head = this.tail = null;
  }
}

export default LRUCache;
