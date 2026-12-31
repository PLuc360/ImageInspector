/**
 * Helpers limiting parallel work.
 */
import * as os from 'node:os';

/**
 * Processes asynchronous tasks with a small concurrency cap.
 *
 * @param items Items to process.
 * @param concurrency Maximum number of parallel workers.
 * @param worker Async callback executed for each item.
 */
export async function processWithConcurrencyLimit<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));
  let nextIndex = 0;

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      await worker(items[currentIndex], currentIndex);
    }
  }));
}

/**
 * Resolves the gallery metadata worker count for the current machine.
 *
 * Gallery opening performs a mix of file reads, metadata extraction and thumbnail
 * generation. A fixed low cap underuses multi-core systems, but an unbounded value
 * would increase memory pressure on large folders.
 *
 * @returns Safe worker count for initial gallery metadata loading.
 */
export function getGalleryMetadataLoadConcurrency(): number {
  const availableParallelism = typeof os.availableParallelism === 'function'
    ? os.availableParallelism()
    : os.cpus().length;

  return Math.max(4, Math.min(8, availableParallelism || 4));
}
