/**
 * Minimal LRU cache backed by a Map (insertion-order eviction of the oldest
 * entry when capacity is exceeded).
 */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();

  constructor(private readonly maxSize: number) {}

  /** Returns the cached value for `key` (refreshing its recency on hit), or `undefined` on miss. */
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    // Refresh recency: delete then re-insert.
    const value = this.map.get(key) as V;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  /** Stores `value` under `key`, evicting the least-recently-used entry if `maxSize` is exceeded. */
  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.maxSize) {
      // Evict the oldest (first) entry.
      this.map.delete(this.map.keys().next().value as K);
    }
  }

  /** Removes `key` from the cache; returns `true` if it existed, `false` otherwise. */
  delete(key: K): boolean {
    return this.map.delete(key);
  }

  /** Returns `true` if `key` is present in the cache without refreshing its recency. */
  has(key: K): boolean {
    return this.map.has(key);
  }

  /** Removes all entries from the cache. */
  clear(): void {
    this.map.clear();
  }

  /** Number of entries currently stored in the cache. */
  get size(): number {
    return this.map.size;
  }
}
