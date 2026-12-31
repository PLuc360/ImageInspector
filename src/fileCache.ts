/**
 * Bounded in-memory caches keyed by file version.
 */
const fileCaches: FileCache<unknown>[] = [];

/**
 * In-memory cache keyed by file version, evicting its oldest entry when full.
 */
export class FileCache<T> {
  private readonly entries = new Map<string, T>();
  private readonly maxEntries: number;

  /**
   * Creates a cache and registers it for file invalidation.
   *
   * @param maxEntries Maximum number of entries kept.
   */
  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
    fileCaches.push(this);
  }

  /**
   * Returns a cached value.
   *
   * @param fileVersionKey Key built by `buildFileVersionKey`.
   * @returns Cached value, or undefined.
   */
  get(fileVersionKey: string): T | undefined {
    return this.entries.get(fileVersionKey);
  }

  /**
   * Stores a value, evicting the oldest entry when the cache is full.
   *
   * @param fileVersionKey Key built by `buildFileVersionKey`.
   * @param value Value to store.
   */
  set(fileVersionKey: string, value: T): void {
    this.entries.delete(fileVersionKey);
    if (this.entries.size >= this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value as string);
    }
    this.entries.set(fileVersionKey, value);
  }

  /**
   * Removes every version of one file.
   *
   * @param filePath Absolute file path.
   */
  invalidate(filePath: string): void {
    for (const key of this.entries.keys()) {
      if (key.startsWith(`${filePath}::`)) {
        this.entries.delete(key);
      }
    }
  }
}

/**
 * Invalidates all in-memory caches associated with one file path.
 *
 * @param filePath Absolute file path whose cached entries should be removed.
 */
export function invalidateFileCaches(filePath: string): void {
  for (const cache of fileCaches) {
    cache.invalidate(filePath);
  }
}
