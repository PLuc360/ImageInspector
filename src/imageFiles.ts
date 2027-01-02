/**
 * Image file helpers: supported formats, file versions, sorting and folder scanning.
 */
import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * Resolves the lowercase file extension for a path.
 *
 * @param filePath Absolute or relative file path.
 * @returns Lowercase extension including the leading dot, or an empty string.
 */
export function getLowercaseExtension(filePath: string): string {
  return path.extname(filePath).toLowerCase();
}

const SUPPORTED_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.ico', '.svg', '.heic', '.heif'];
export const SUPPORTED_IMAGE_FILTER_EXTENSIONS = SUPPORTED_IMAGE_EXTENSIONS.map((extension) => extension.replace('.', ''));
export type FileVersionInfo = {
  key: string;
  sizeBytes: number;
  mtimeMs: number;
};

/**
 * Builds a stable cache key that encodes the file path, size and modification timestamp.
 *
 * @param filePath Absolute file path.
 * @param size File size in bytes.
 * @param mtimeMs Last-modified timestamp in milliseconds.
 * @returns Unique string key for caching purposes.
 */
function buildFileVersionKey(filePath: string, size: number, mtimeMs: number): string {
  return `${filePath}::${String(size)}::${String(mtimeMs)}`;
}

/**
 * Reads file stats and returns a stable version key for caching.
 *
 * @param filePath Absolute file path.
 * @returns Version key string encoding path, size and mtime.
 */
export async function getFileVersionKey(filePath: string): Promise<string> {
  const stats = await fs.stat(filePath);
  return buildFileVersionKey(filePath, stats.size, stats.mtimeMs);
}

/**
 * Reads file stats and returns a structured version info object.
 *
 * @param filePath Absolute file path.
 * @returns Object containing the version key, size in bytes and mtime.
 */
export async function getFileVersionInfo(filePath: string): Promise<FileVersionInfo> {
  const stats = await fs.stat(filePath);
  const sizeBytes = typeof stats.size === 'bigint' ? Number(stats.size) : stats.size;
  const mtimeMs = typeof stats.mtimeMs === 'number' && Number.isFinite(stats.mtimeMs)
    ? stats.mtimeMs
    : 0;
  return {
    key: buildFileVersionKey(filePath, sizeBytes, mtimeMs),
    sizeBytes,
    mtimeMs
  };
}

/** Subfolder depth including every level. */
export const ALL_SUBFOLDER_LEVELS = -1;

/**
 * Indicates whether a folder is close enough to the gallery folder to be displayed.
 *
 * @param level Number of folders between both, 0 for the gallery folder itself.
 * @param subfolderDepth Number of displayed levels, or `ALL_SUBFOLDER_LEVELS`.
 * @returns True when its images are displayed.
 */
export function isWithinDepth(level: number, subfolderDepth: number): boolean {
  return subfolderDepth === ALL_SUBFOLDER_LEVELS || level <= subfolderDepth;
}

/**
 * Scans a folder for supported image files.
 *
 * @param folderPath Absolute path to the folder.
 * @param subfolderDepth Number of subfolder levels to read as well, or `ALL_SUBFOLDER_LEVELS`.
 * @returns Unsorted list of absolute image file paths.
 */
export async function scanFolderImages(folderPath: string, subfolderDepth: number): Promise<string[]> {
  const imagePaths: string[] = [];
  const pendingFolders = [{ folder: folderPath, level: 0 }];
  for (let next = pendingFolders.pop(); next; next = pendingFolders.pop()) {
    const { folder, level } = next;
    let entries;
    try {
      entries = await fs.readdir(folder, { withFileTypes: true });
    } catch (error) {
      if (level === 0) {
        throw error;
      }
      // Ignore a subfolder that is protected, or was just removed.
      continue;
    }

    for (const entry of entries) {
      if (entry.isFile() && isSupportedImage(entry.name)) {
        imagePaths.push(path.join(folder, entry.name));
      } else if (entry.isDirectory() && isWithinDepth(level + 1, subfolderDepth) && !isIgnoredFolder(entry.name)) {
        pendingFolders.push({ folder: path.join(folder, entry.name), level: level + 1 });
      }
    }
  }
  return imagePaths;
}

/**
 * Indicates whether a subfolder is left out of galleries: hidden folders and installed packages.
 *
 * @param folderName Folder name.
 * @returns True when its images are not displayed.
 */
export function isIgnoredFolder(folderName: string): boolean {
  return folderName.startsWith('.') || folderName === 'node_modules';
}

/**
 * Sorts file paths by name, using the natural order of the gallery.
 *
 * @param filePaths File paths, sorted in place.
 * @returns The same array.
 */
export function sortByFileName(filePaths: string[]): string[] {
  return filePaths.sort((left, right) => compareFileNames(path.basename(left), path.basename(right)));
}

/** Sorting with a shared collator is much faster than `localeCompare` on large folders. */
const fileNameCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * Compares two file names using the natural order of the gallery.
 *
 * @param left First file name.
 * @param right Second file name.
 * @returns Negative, zero or positive sort result.
 */
export function compareFileNames(left: string, right: string): number {
  return fileNameCollator.compare(left, right);
}

/**
 * Checks whether a file path uses a supported image extension.
 * @param filePath File system path.
 * @returns True when the file extension is supported.
 */
export function isSupportedImage(filePath: string): boolean {
  const extension = getLowercaseExtension(filePath);
  return SUPPORTED_IMAGE_EXTENSIONS.includes(extension);
}

/**
 * Builds a user-friendly image loading error message.
 * @param filePath Absolute image path.
 * @param error Caught error object.
 * @returns Human-readable error message.
 */
export function getImageLoadErrorMessage(filePath: string, error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const extension = getLowercaseExtension(filePath);
  const isHeifFamily = extension === '.heic' || extension === '.heif';

  if (!isHeifFamily) {
    return rawMessage;
  }

  return [
    'Unable to decode this HEIC/HEIF image in this environment.',
    'HEIC/HEIF support depends on native libraries available to sharp.',
    `Technical detail: ${rawMessage}`
  ].join(' ');
}

/**
 * Formats a byte size into a human-readable unit string.
 * @param bytes Raw file size in bytes.
 * @returns Formatted size string.
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** unitIndex;
  return `${value.toFixed(unitIndex === 0 ? 0 : 2)} ${units[unitIndex]}`;
}
