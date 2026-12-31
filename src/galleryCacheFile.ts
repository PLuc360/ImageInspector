/**
 * Append-only cache file: one JSON line per change, the last line of a key being the current one.
 *
 * Galleries can hold tens of thousands of thumbnails, so a change must not rewrite the whole file.
 */
import * as fs from 'fs/promises';

const LINES_PER_WRITE = 500;
const MAX_STALE_LINES = 1000;
const NEW_LINE = 10;

/** Cache changes by key, removed keys being null. */
export type CacheChanges = ReadonlyMap<string, unknown>;

/**
 * Reads a cache file, and compacts it when it holds too many outdated lines.
 *
 * @param filePath Cache file path.
 * @returns Current values by key, or undefined when the file does not exist.
 */
export async function readCacheFile(filePath: string): Promise<Map<string, unknown> | undefined> {
  let content: Buffer;
  try {
    content = await fs.readFile(filePath);
  } catch {
    return undefined;
  }

  const values = new Map<string, unknown>();
  let lineCount = 0;
  for (let start = 0; start < content.length;) {
    const newLineAt = content.indexOf(NEW_LINE, start);
    const end = newLineAt === -1 ? content.length : newLineAt;
    if (end > start) {
      lineCount += 1;
      try {
        const [key, value] = JSON.parse(content.toString('utf8', start, end)) as [string, unknown];
        if (value === null) {
          values.delete(key);
        } else {
          values.set(key, value);
        }
      } catch {
        // Ignore a line truncated by an interrupted write.
      }
    }
    start = end + 1;
  }

  if (lineCount - values.size > Math.max(MAX_STALE_LINES, values.size)) {
    await rewriteCacheFile(filePath, values);
  }
  return values;
}

/**
 * Appends changes to a cache file.
 *
 * @param filePath Cache file path.
 * @param changes Changed values.
 */
export async function appendToCacheFile(filePath: string, changes: CacheChanges): Promise<void> {
  const file = await fs.open(filePath, 'a');
  try {
    let lines = '';
    let lineCount = 0;
    for (const change of changes) {
      // The leading line break isolates a line truncated by an interrupted write.
      lines += `\n${JSON.stringify(change)}`;
      lineCount += 1;
      if (lineCount % LINES_PER_WRITE === 0) {
        await file.appendFile(lines);
        lines = '';
      }
    }
    await file.appendFile(lines);
  } finally {
    await file.close();
  }
}

/**
 * Replaces a cache file with the given values.
 *
 * @param filePath Cache file path.
 * @param values Current values by key.
 */
export async function rewriteCacheFile(filePath: string, values: CacheChanges): Promise<void> {
  const tempFilePath = `${filePath}.${String(process.pid)}.tmp`;
  await fs.rm(tempFilePath, { force: true });
  await appendToCacheFile(tempFilePath, values);
  await fs.rename(tempFilePath, filePath);
}
