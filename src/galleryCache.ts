/**
 * Gallery metadata, persisted on disk with one cache file per folder.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import { processWithConcurrencyLimit } from './concurrency';
import { appendToCacheFile, readCacheFile, rewriteCacheFile } from './galleryCacheFile';
import { getImageDetails } from './imageDetails';
import { type FileVersionInfo, getFileVersionInfo } from './imageFiles';
import { galleryThumbnailCache, getGalleryThumbnailSource } from './imageSources';

export type GalleryImageMeta = {
  src: string;
  thumbUrl?: string;
  filePath: string;
  name: string;
  /** Subfolder relative to the gallery, empty for its own images. Not persisted: it depends on the gallery. */
  folder?: string;
  type: string;
  size: number;
  width: number;
  height: number;
  mtimeMs: number;
  sortMtimeMs?: number;
};

type PersistedGalleryImageCacheEntry = {
  versionKey: string;
  name: string;
  type: string;
  size: number;
  width: number;
  height: number;
  mtimeMs: number;
  thumbUrl: string;
  sortMtimeMs: number;
};

type FolderGalleryCache = Map<string, PersistedGalleryImageCacheEntry>;

const GALLERY_VERSION_INFO_LOAD_CONCURRENCY = 32;
const CACHE_WRITE_DELAY_MS = 200;
let galleryPersistentCacheDirectory: vscode.Uri | undefined;
const folderGalleryCaches = new Map<string, Promise<FolderGalleryCache>>();
/** Changes not written to disk yet, by folder. */
const pendingCacheChanges = new Map<string, Map<string, PersistedGalleryImageCacheEntry | null>>();
let cacheWriteTask: Promise<void> = Promise.resolve();

/**
 * Initializes the persistent gallery cache directory inside VS Code storage.
 *
 * @param context Extension context used to resolve the storage location.
 */
export async function initializePersistentGalleryCache(context: vscode.ExtensionContext): Promise<void> {
  galleryPersistentCacheDirectory = vscode.Uri.joinPath(context.globalStorageUri, 'gallery-cache');
  await vscode.workspace.fs.createDirectory(galleryPersistentCacheDirectory);
}

/**
 * Returns the on-disk cache file path for one folder gallery.
 *
 * @param folderPath Absolute folder path.
 * @param extension File extension, which depends on the cache format.
 * @returns Cache file path, or undefined when the storage directory is unavailable.
 */
function getFolderGalleryCacheFilePath(folderPath: string, extension: '.jsonl' | '.json' = '.jsonl'): string | undefined {
  if (!galleryPersistentCacheDirectory) {
    return undefined;
  }

  const folderHash = createHash('sha1').update(folderPath).digest('hex');
  return path.join(galleryPersistentCacheDirectory.fsPath, `${folderHash}${extension}`);
}

/**
 * Validates one parsed persisted gallery cache entry.
 *
 * @param value Parsed JSON value.
 * @returns True when the value matches the expected persisted entry shape.
 */
function isPersistedGalleryImageCacheEntry(value: unknown): value is PersistedGalleryImageCacheEntry {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<PersistedGalleryImageCacheEntry>;
  return typeof candidate.versionKey === 'string'
    && typeof candidate.name === 'string'
    && typeof candidate.type === 'string'
    && typeof candidate.size === 'number'
    && typeof candidate.width === 'number'
    && typeof candidate.height === 'number'
    && typeof candidate.mtimeMs === 'number'
    && typeof candidate.thumbUrl === 'string'
    && typeof candidate.sortMtimeMs === 'number';
}

/**
 * Loads the persisted cache for one folder, keeping a validated in-memory copy.
 *
 * @param folderPath Absolute folder path.
 * @returns Cached entries by image file path.
 */
function loadFolderGalleryCache(folderPath: string): Promise<FolderGalleryCache> {
  let cache = folderGalleryCaches.get(folderPath);
  if (!cache) {
    cache = readFolderGalleryCache(folderPath);
    folderGalleryCaches.set(folderPath, cache);
  }

  return cache;
}

/**
 * Reads the cache file of one folder.
 *
 * @param folderPath Absolute folder path.
 * @returns Valid entries, or an empty cache when it cannot be read.
 */
async function readFolderGalleryCache(folderPath: string): Promise<FolderGalleryCache> {
  const cache: FolderGalleryCache = new Map();
  const cacheFilePath = getFolderGalleryCacheFilePath(folderPath);
  if (!cacheFilePath) {
    return cache;
  }

  try {
    const values = await readCacheFile(cacheFilePath) ?? await migrateFolderGalleryCache(folderPath, cacheFilePath);
    for (const [filePath, entry] of values) {
      if (isPersistedGalleryImageCacheEntry(entry)) {
        cache.set(filePath, fixSwappedDimensions(entry));
      }
    }
  } catch {
    // Rebuild the cache when it is unreadable.
  }

  return cache;
}

/**
 * Corrects the dimensions stored by versions before 1.25, which ignored the EXIF orientation.
 *
 * The thumbnail is displayed upright, so its shape tells whether the width and height are swapped.
 *
 * @param entry Persisted cache entry.
 * @returns Entry with the dimensions of the displayed image.
 */
function fixSwappedDimensions(entry: PersistedGalleryImageCacheEntry): PersistedGalleryImageCacheEntry {
  const thumbnail = readWebpDimensions(entry.thumbUrl);
  return thumbnail && (thumbnail.width - thumbnail.height) * (entry.width - entry.height) < 0
    ? { ...entry, width: entry.height, height: entry.width }
    : entry;
}

/**
 * Reads the dimensions of a lossy WebP thumbnail without decoding it.
 *
 * @param dataUri Thumbnail data URI.
 * @returns Dimensions, or undefined for another format.
 */
function readWebpDimensions(dataUri: string): { width: number; height: number } | undefined {
  const prefix = 'data:image/webp;base64,';
  if (!dataUri.startsWith(prefix)) {
    return undefined;
  }

  const header = Buffer.from(dataUri.slice(prefix.length, prefix.length + 40), 'base64');
  const chunkType = header.toString('latin1', 12, 16);
  if (header.length < 30 || (chunkType !== 'VP8 ' && chunkType !== 'VP8X')) {
    return undefined;
  }
  return chunkType === 'VP8 '
    ? { width: header.readUInt16LE(26) & 0x3FFF, height: header.readUInt16LE(28) & 0x3FFF }
    : { width: header.readUIntLE(24, 3) + 1, height: header.readUIntLE(27, 3) + 1 };
}

/**
 * Converts the cache written by versions before 1.21, a single JSON object rewritten on each change.
 *
 * @param folderPath Absolute folder path.
 * @param cacheFilePath Cache file to create.
 * @returns Entries of the previous cache, if any.
 */
async function migrateFolderGalleryCache(folderPath: string, cacheFilePath: string): Promise<Map<string, unknown>> {
  const previousFilePath = getFolderGalleryCacheFilePath(folderPath, '.json');
  if (!previousFilePath) {
    return new Map();
  }

  try {
    const { items } = JSON.parse(await fs.readFile(previousFilePath, 'utf8')) as { items?: object };
    const values = new Map<string, unknown>(Object.entries(items ?? {}));
    await rewriteCacheFile(cacheFilePath, values);
    await fs.rm(previousFilePath, { force: true });
    return values;
  } catch {
    return new Map();
  }
}

/**
 * Updates one entry in the cache of its folder, and schedules one grouped disk write.
 *
 * @param filePath Absolute image file path.
 * @param entry New entry, or null to remove it.
 */
async function updateFolderGalleryCache(
  filePath: string,
  entry: PersistedGalleryImageCacheEntry | null
): Promise<void> {
  const folderPath = path.dirname(filePath);
  const cache = await loadFolderGalleryCache(folderPath);
  if (entry) {
    cache.set(filePath, entry);
  } else if (!cache.delete(filePath)) {
    return;
  }

  const pendingChanges = pendingCacheChanges.get(folderPath);
  if (pendingChanges) {
    pendingChanges.set(filePath, entry);
    return;
  }

  pendingCacheChanges.set(folderPath, new Map([[filePath, entry]]));
  setTimeout(() => {
    const changes = pendingCacheChanges.get(folderPath);
    const cacheFilePath = getFolderGalleryCacheFilePath(folderPath);
    pendingCacheChanges.delete(folderPath);
    if (changes && cacheFilePath) {
      cacheWriteTask = cacheWriteTask
        .then(() => appendToCacheFile(cacheFilePath, changes))
        .catch(() => {
          // Ignore cache write errors and continue with runtime behavior.
        });
    }
  }, CACHE_WRITE_DELAY_MS);
}

/**
 * Removes one image entry from the persisted folder cache.
 *
 * @param filePath Absolute image file path.
 */
export async function removePersistedGalleryImageMeta(filePath: string): Promise<void> {
  await updateFolderGalleryCache(filePath, null);
}

/**
 * Removes the persisted entries of files that no longer exist in a folder and its displayed subfolders.
 *
 * @param folderPath Absolute folder path.
 * @param existingFilePaths Image files currently in the gallery.
 */
export async function prunePersistedGalleryImageMetas(
  folderPath: string,
  existingFilePaths: readonly string[]
): Promise<void> {
  const existingPaths = new Set(existingFilePaths);
  for (const cachedFolderPath of new Set([folderPath, ...existingFilePaths.map((filePath) => path.dirname(filePath))])) {
    for (const filePath of Array.from((await loadFolderGalleryCache(cachedFolderPath)).keys())) {
      if (!existingPaths.has(filePath)) {
        await updateFolderGalleryCache(filePath, null);
      }
    }
  }
}

/**
 * Converts one persisted cache entry back to runtime gallery metadata.
 *
 * @param filePath Absolute image file path.
 * @param entry Persisted cache entry.
 * @returns Runtime gallery metadata.
 */
function toGalleryImageMeta(filePath: string, entry: PersistedGalleryImageCacheEntry): GalleryImageMeta {
  return {
    src: '',
    thumbUrl: entry.thumbUrl,
    filePath,
    name: entry.name,
    type: entry.type,
    size: entry.size,
    width: entry.width,
    height: entry.height,
    mtimeMs: entry.mtimeMs,
    sortMtimeMs: entry.sortMtimeMs
  };
}

/**
 * Restores cached gallery metadata when the file version still matches.
 *
 * @param filePath Absolute image file path.
 * @param fileVersionInfo Current file version information.
 * @returns Cached gallery metadata when available and still valid.
 */
export async function getPersistedGalleryImageMeta(
  filePath: string,
  fileVersionInfo: FileVersionInfo
): Promise<GalleryImageMeta | undefined> {
  const cachedEntry = (await loadFolderGalleryCache(path.dirname(filePath))).get(filePath);
  if (!cachedEntry || cachedEntry.versionKey !== fileVersionInfo.key) {
    return undefined;
  }

  galleryThumbnailCache.set(fileVersionInfo.key, cachedEntry.thumbUrl);
  return toGalleryImageMeta(filePath, cachedEntry);
}

/**
 * Stores one fully resolved gallery metadata entry in the persistent folder cache.
 *
 * @param fileVersionInfo Current file version information.
 * @param meta Runtime gallery metadata to persist.
 */
async function persistGalleryImageMeta(
  fileVersionInfo: FileVersionInfo,
  meta: GalleryImageMeta
): Promise<void> {
  await updateFolderGalleryCache(meta.filePath, {
    versionKey: fileVersionInfo.key,
    name: meta.name,
    type: meta.type,
    size: meta.size,
    width: meta.width,
    height: meta.height,
    mtimeMs: meta.mtimeMs,
    thumbUrl: meta.thumbUrl ?? '',
    sortMtimeMs: meta.sortMtimeMs ?? meta.mtimeMs
  });
}

/**
 * Loads current file version information for a list of images with bounded concurrency.
 *
 * @param imagePaths Absolute image file paths.
 * @returns Version info map keyed by file path.
 */
export async function loadGalleryFileVersionInfos(imagePaths: readonly string[]): Promise<Map<string, FileVersionInfo>> {
  const versionInfoByPath = new Map<string, FileVersionInfo>();

  await processWithConcurrencyLimit(imagePaths, GALLERY_VERSION_INFO_LOAD_CONCURRENCY, async (filePath) => {
    try {
      const versionInfo = await getFileVersionInfo(filePath);
      versionInfoByPath.set(filePath, versionInfo);
    } catch {
      // Ignore files that disappear during scan.
    }
  });

  return versionInfoByPath;
}

/**
 * Resolves gallery metadata, preferring the persistent folder cache before recomputing.
 *
 * @param filePath Absolute image file path.
 * @param fileVersionInfo Current file version information.
 * @returns Gallery metadata, without dimensions when the image cannot be decoded.
 */
export async function resolveGalleryImageMeta(
  filePath: string,
  fileVersionInfo: FileVersionInfo
): Promise<GalleryImageMeta> {
  const persistedMeta = await getPersistedGalleryImageMeta(filePath, fileVersionInfo);
  if (persistedMeta) {
    return persistedMeta;
  }

  const [details, thumbUrl] = await Promise.all([
    getImageDetails(filePath, fileVersionInfo).catch(() => undefined),
    getGalleryThumbnailSource(filePath, fileVersionInfo).catch(() => '')
  ]);

  if (!details) {
    // Report unreadable images as loaded, without caching them so they are retried next time.
    return {
      src: '',
      thumbUrl,
      filePath,
      name: path.basename(filePath),
      type: 'Unknown',
      size: fileVersionInfo.sizeBytes,
      width: 0,
      height: 0,
      mtimeMs: fileVersionInfo.mtimeMs,
      sortMtimeMs: fileVersionInfo.mtimeMs
    };
  }

  const resolvedMeta: GalleryImageMeta = {
    src: '',
    thumbUrl,
    filePath,
    name: details.fileName,
    type: details.format,
    size: details.sizeBytes,
    width: details.width,
    height: details.height,
    mtimeMs: fileVersionInfo.mtimeMs,
    sortMtimeMs: fileVersionInfo.mtimeMs
  };

  await persistGalleryImageMeta(fileVersionInfo, resolvedMeta);
  return resolvedMeta;
}
