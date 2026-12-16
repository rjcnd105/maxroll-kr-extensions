export const DEFAULT_LRU_MAX_SIZE = 512;

/**
 * Bounded O(1) Least-Recently-Used cache backed by ES Map insertion order.
 */
export class LruCache<K, V> {
  readonly maxSize: number;
  private readonly map = new Map<K, V>();

  constructor(maxSize: number = DEFAULT_LRU_MAX_SIZE) {
    if (!Number.isInteger(maxSize) || maxSize < 1) {
      throw new RangeError(`LruCache maxSize must be a positive integer, got ${maxSize}`);
    }
    this.maxSize = maxSize;
  }

  get size(): number {
    return this.map.size;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  get(key: K): V | undefined {
    const value = this.map.get(key);
    if (value !== undefined) {
      this.map.delete(key);
      this.map.set(key, value);
      return value;
    }
    if (this.map.has(key)) {
      this.map.delete(key);
      this.map.set(key, undefined as V);
    }
    return undefined;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldest = this.map.keys().next();
      if (!oldest.done) {
        this.map.delete(oldest.value);
      }
    }
    this.map.set(key, value);
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}
