/**
 * Safe file replacement for edited images.
 */
import * as fs from 'fs/promises';
import * as path from 'path';

const TEMP_FILE_PREFIX = '.imageinspector-edit-';
const RETRY_DELAYS_MS = [80, 160, 320, 640, 1000];
const RETRYABLE_ERROR_CODES = ['UNKNOWN', 'EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'];

/**
 * Extracts a Node-style filesystem error code when available.
 *
 * @param error Caught error value.
 * @returns Error code such as EPERM/EACCES/EBUSY, or undefined.
 */
export function getNodeLikeErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) {
    return undefined;
  }

  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.length > 0 ? code : undefined;
}

/**
 * Writes an edited image, falling back to a temporary file replacement.
 *
 * A direct overwrite can succeed even when replacing or deleting the file is blocked. The fallback
 * reduces locking issues on Windows when another process is reading the original file.
 *
 * @param targetPath Absolute path of the image file to overwrite.
 * @param buffer Edited image bytes.
 */
export async function writeEditedImageFile(targetPath: string, buffer: Buffer): Promise<void> {
  const directoryPath = path.dirname(targetPath);
  await cleanupStaleTempFiles(directoryPath);

  try {
    await retryOnFileLock(() => fs.writeFile(targetPath, buffer));
    return;
  } catch {
    // Fallback to temp-file replacement strategy.
  }

  const tempFilePath = path.join(
    directoryPath,
    `${TEMP_FILE_PREFIX}${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`
  );
  try {
    await fs.writeFile(tempFilePath, buffer);
    await retryOnFileLock(async () => {
      await fs.rm(targetPath, { force: true });
      await fs.rename(tempFilePath, targetPath);
    });
  } catch (error) {
    await fs.rm(tempFilePath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Runs a file operation, retrying it on transient lock or contention errors.
 *
 * @param operation File operation to run.
 */
async function retryOnFileLock(operation: () => Promise<void>): Promise<void> {
  for (const retryDelayMs of RETRY_DELAYS_MS) {
    try {
      await operation();
      return;
    } catch (error) {
      if (!RETRYABLE_ERROR_CODES.includes(getNodeLikeErrorCode(error) ?? '')) {
        throw error;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }

  await operation();
}

/**
 * Cleans stale temporary files left by interrupted edit operations.
 *
 * @param directoryPath Directory to scan.
 */
async function cleanupStaleTempFiles(directoryPath: string): Promise<void> {
  try {
    const fileNames = await fs.readdir(directoryPath);
    for (const fileName of fileNames.filter((name) => name.startsWith(TEMP_FILE_PREFIX))) {
      await fs.rm(path.join(directoryPath, fileName), { force: true }).catch(() => undefined);
    }
  } catch {
    // Ignore directory read errors during cleanup.
  }
}
