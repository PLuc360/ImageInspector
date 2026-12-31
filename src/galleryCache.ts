/**
 * Gallery metadata, persisted on disk with one cache file per folder.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import { processWithConcurrencyLimit } from './concurrency';
import { getImageDetails } from './imageDetails';
import { type FileVersionInfo, getFileVersionInfo } from './imageFiles';
import { galleryThumbnailCache, getGalleryThumbnailSource } from './imageSources';

export type GalleryImageMeta = {
  src: string;
  thumbUrl?: string;
  filePath: string;
  name: string;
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

type PersistedFolderGalleryCache = {
  version: 1;
  folderPath: string;
  updatedAt: number;
  items: Record<string, PersistedGalleryImageCacheEntry>;
};

const PERSISTED_GALLERY_CACHE_VERSION = 1;
const GALLERY_VERSION_INFO_LOAD_CONCURRENCY = 32;
let galleryPersistentCacheDirectory: vscode.Uri | undefined;
const folderGalleryCacheMemoryStore = new Map<string, PersistedFolderGalleryCache>();
const folderGalleryCacheWriteTimers = new Map<string, ReturnType<typeof setTimeout>>();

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
 * @returns Cache file URI, or undefined when the storage directory is unavailable.
 */
function getFolderGalleryCacheFileUri(folderPath: string): vscode.Uri | undefined {
  if (!galleryPersistentCacheDirectory) {
    return undefined;
  }

  const folderHash = createHash('sha1').update(folderPath).digest('hex');
  return vscode.Uri.joinPath(galleryPersistentCacheDirectory, `${folderHash}.json`);
}

/**
 * Builds an empty persistent cache payload for one gallery folder.
 *
 * @param folderPath Absolute folder path.
 * @returns Empty cache object.
 */
function createEmptyFolderGalleryCache(folderPath: string): PersistedFolderGalleryCache {
  return {
    version: PERSISTED_GALLERY_CACHE_VERSION,
    folderPath,
    updatedAt: Date.now(),
    items: {}
  };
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
 * @returns Persistent cache object for the folder.
 */
async function loadFolderGalleryCache(folderPath: string): Promise<PersistedFolderGalleryCache> {
  const cached = folderGalleryCacheMemoryStore.get(folderPath);
  if (cached) {
    return cached;
  }

  const cacheFileUri = getFolderGalleryCacheFileUri(folderPath);
  if (!cacheFileUri) {
    const emptyCache = createEmptyFolderGalleryCache(folderPath);
    folderGalleryCacheMemoryStore.set(folderPath, emptyCache);
    return emptyCache;
  }

  try {
    const rawCache = await fs.readFile(cacheFileUri.fsPath, 'utf8');
    const parsedCache = JSON.parse(rawCache) as {
      version?: unknown;
      folderPath?: unknown;
      updatedAt?: unknown;
      items?: unknown;
    };

    const itemsRecord: Record<string, PersistedGalleryImageCacheEntry> = {};
    if (parsedCache.items && typeof parsedCache.items === 'object') {
      for (const [filePath, entry] of Object.entries(parsedCache.items as Record<string, unknown>)) {
        if (typeof filePath === 'string' && isPersistedGalleryImageCacheEntry(entry)) {
          itemsRecord[filePath] = entry;
        }
      }
    }

    const normalizedCache: PersistedFolderGalleryCache = {
      version: PERSISTED_GALLERY_CACHE_VERSION,
      folderPath,
      updatedAt: typeof parsedCache.updatedAt === 'number' ? parsedCache.updatedAt : 0,
      items: itemsRecord
    };

    folderGalleryCacheMemoryStore.set(folderPath, normalizedCache);
    return normalizedCache;
  } catch {
    const emptyCache = createEmptyFolderGalleryCache(folderPath);
    folderGalleryCacheMemoryStore.set(folderPath, emptyCache);
    return emptyCache;
  }
}

/**
 * Writes one folder cache to disk.
 *
 * @param folderPath Absolute folder path.
 */
async function persistFolderGalleryCache(folderPath: string): Promise<void> {
  const cacheFileUri = getFolderGalleryCacheFileUri(folderPath);
  const cachePayload = folderGalleryCacheMemoryStore.get(folderPath);
  if (!cacheFileUri || !cachePayload) {
    return;
  }

  cachePayload.updatedAt = Date.now();
  await fs.writeFile(cacheFileUri.fsPath, JSON.stringify(cachePayload), 'utf8');
}

/**
 * Schedules one batched disk write for a folder gallery cache.
 *
 * @param folderPath Absolute folder path.
 */
function scheduleFolderGalleryCachePersist(folderPath: string): void {
  const existingTimer = folderGalleryCacheWriteTimers.get(folderPath);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  const nextTimer = setTimeout(() => {
    folderGalleryCacheWriteTimers.delete(folderPath);
    persistFolderGalleryCache(folderPath).catch(() => {
      // Ignore cache write errors and continue with runtime behavior.
    });
  }, 200);

  folderGalleryCacheWriteTimers.set(folderPath, nextTimer);
}

/**
 * Removes one image entry from the persisted folder cache.
 *
 * @param folderPath Absolute folder path.
 * @param filePath Absolute image file path.
 */
export async function removePersistedGalleryImageMeta(folderPath: string, filePath: string): Promise<void> {
  const cachePayload = await loadFolderGalleryCache(folderPath);
  if (!(filePath in cachePayload.items)) {
    return;
  }

  delete cachePayload.items[filePath];
  scheduleFolderGalleryCachePersist(folderPath);
}

/**
 * Removes the persisted entries of files that no longer exist in the folder.
 *
 * @param folderPath Absolute folder path.
 * @param existingFilePaths Image files currently in the folder.
 */
export async function prunePersistedGalleryImageMetas(
  folderPath: string,
  existingFilePaths: readonly string[]
): Promise<void> {
  const { items } = await loadFolderGalleryCache(folderPath);
  const existingPaths = new Set(existingFilePaths);
  const missingPaths = Object.keys(items).filter((filePath) => !existingPaths.has(filePath));
  if (missingPaths.length === 0) {
    return;
  }

  for (const filePath of missingPaths) {
    delete items[filePath];
  }
  scheduleFolderGalleryCachePersist(folderPath);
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
 * @param folderPath Absolute folder path.
 * @param filePath Absolute image file path.
 * @param fileVersionInfo Current file version information.
 * @returns Cached gallery metadata when available and still valid.
 */
export async function getPersistedGalleryImageMeta(
  folderPath: string,
  filePath: string,
  fileVersionInfo: FileVersionInfo
): Promise<GalleryImageMeta | undefined> {
  const cachePayload = await loadFolderGalleryCache(folderPath);
  const cachedEntry = cachePayload.items[filePath];
  if (!cachedEntry || cachedEntry.versionKey !== fileVersionInfo.key) {
    return undefined;
  }

  galleryThumbnailCache.set(fileVersionInfo.key, cachedEntry.thumbUrl);
  return toGalleryImageMeta(filePath, cachedEntry);
}

/**
 * Stores one fully resolved gallery metadata entry in the persistent folder cache.
 *
 * @param folderPath Absolute folder path.
 * @param fileVersionInfo Current file version information.
 * @param meta Runtime gallery metadata to persist.
 */
async function persistGalleryImageMeta(
  folderPath: string,
  fileVersionInfo: FileVersionInfo,
  meta: GalleryImageMeta
): Promise<void> {
  const cachePayload = await loadFolderGalleryCache(folderPath);
  cachePayload.items[meta.filePath] = {
    versionKey: fileVersionInfo.key,
    name: meta.name,
    type: meta.type,
    size: meta.size,
    width: meta.width,
    height: meta.height,
    mtimeMs: meta.mtimeMs,
    thumbUrl: meta.thumbUrl ?? '',
    sortMtimeMs: meta.sortMtimeMs ?? meta.mtimeMs
  };
  scheduleFolderGalleryCachePersist(folderPath);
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
 * @param folderPath Absolute folder path.
 * @param filePath Absolute image file path.
 * @param fileVersionInfo Current file version information.
 * @returns Gallery metadata, without dimensions when the image cannot be decoded.
 */
export async function resolveGalleryImageMeta(
  folderPath: string,
  filePath: string,
  fileVersionInfo: FileVersionInfo
): Promise<GalleryImageMeta> {
  const persistedMeta = await getPersistedGalleryImageMeta(folderPath, filePath, fileVersionInfo);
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

  await persistGalleryImageMeta(folderPath, fileVersionInfo, resolvedMeta);
  return resolvedMeta;
}
