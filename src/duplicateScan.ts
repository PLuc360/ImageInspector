/**
 * Detection of identical files among gallery images.
 */
import * as fs from 'fs/promises';
import { createHash } from 'node:crypto';
import { processWithConcurrencyLimit } from './concurrency';
import type { GalleryImageMeta } from './galleryCache';
import { compareFileNames } from './imageFiles';

export interface DuplicateGroupMessage {
  thumbnailSrc: string;
  fileNames: string[];
  filePaths: string[];
  fileCount: number;
  /** Size in bytes, or 0 while the metadata is loading. */
  size: number;
  width: number;
  height: number;
}

/**
 * Finds groups of identical files.
 *
 * Files are first grouped by size, then only files sharing their size are hashed.
 *
 * @param images Gallery images to compare.
 * @param isCancelled Returns whether the scan must stop.
 * @param onProgress Called with the number of hashed files and the number of files to hash.
 * @returns Groups sorted by file name, and the number of hashed files.
 */
export async function findDuplicateGroups(
  images: readonly GalleryImageMeta[],
  isCancelled: () => boolean,
  onProgress: (completed: number, total: number) => Promise<void>
): Promise<{ groups: DuplicateGroupMessage[]; hashedFileCount: number }> {
  const sizes = await Promise.all(images.map((image) => getImageFileSize(image)));
  const imagesBySize = groupBy(images, (_image, index) => sizes[index]);
  imagesBySize.delete(0);
  const candidates = Array.from(imagesBySize.values()).filter((group) => group.length > 1).flat();
  if (candidates.length === 0) {
    return { groups: [], hashedFileCount: 0 };
  }

  await onProgress(0, candidates.length);
  const hashes: string[] = candidates.map(() => '');
  let completed = 0;
  await processWithConcurrencyLimit(candidates, 4, async (candidate, index) => {
    if (isCancelled()) {
      return;
    }

    try {
      hashes[index] = createHash('sha1').update(await fs.readFile(candidate.filePath)).digest('hex');
    } catch {
      // Ignore unreadable files and continue the scan.
    }

    completed += 1;
    if (completed % 4 === 0 || completed >= candidates.length) {
      await onProgress(completed, candidates.length);
    }
  });

  const imagesByHash = groupBy(candidates, (_candidate, index) => hashes[index]);
  imagesByHash.delete('');
  const groups = Array.from(imagesByHash.values())
    .filter((group) => group.length > 1)
    .sort((left, right) => compareFileNames(left[0].name, right[0].name))
    .map((group) => ({
      thumbnailSrc: group[0].thumbUrl || '',
      fileNames: group.map((image) => image.name),
      filePaths: group.map((image) => image.filePath),
      fileCount: group.length,
      size: group[0].size,
      width: group[0].width,
      height: group[0].height
    }));
  return { groups, hashedFileCount: candidates.length };
}

/**
 * Returns the size of an image file, reading it from disk while its metadata is loading.
 *
 * @param image Gallery image.
 * @returns Size in bytes, or 0 when the file is unreadable.
 */
async function getImageFileSize(image: GalleryImageMeta): Promise<number> {
  if (image.size > 0) {
    return image.size;
  }

  try {
    return (await fs.stat(image.filePath)).size;
  } catch {
    return 0;
  }
}

/**
 * Groups items by key, preserving their order.
 *
 * @param items Items to group.
 * @param getKey Returns the key of one item.
 * @returns Items by key.
 */
function groupBy<T, K>(items: readonly T[], getKey: (item: T, index: number) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  items.forEach((item, index) => {
    const key = getKey(item, index);
    const group = groups.get(key);
    if (group) {
      group.push(item);
    } else {
      groups.set(key, [item]);
    }
  });
  return groups;
}
