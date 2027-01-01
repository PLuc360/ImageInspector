/**
 * Detection of identical files among gallery images.
 */
import * as fs from 'fs/promises';
import { createHash } from 'node:crypto';
import { processWithConcurrencyLimit } from './concurrency';
import type { GalleryImageMeta } from './galleryCache';
import { compareFileNames, getFileVersionInfo } from './imageFiles';

export interface DuplicateGroup {
  thumbnailSrc: string;
  fileNames: string[];
  filePaths: string[];
  /** File that stays when the copies are deleted. */
  keptPath: string;
  /** Size of each file in bytes. */
  size: number;
  width: number;
  height: number;
}

/** Hash of a file, valid while its size and modification date do not change. */
export interface KnownFileHash {
  size: number;
  mtimeMs: number;
  hash: string;
}

/**
 * Finds groups of identical files.
 *
 * Files are first grouped by size, then only files sharing their size are hashed.
 *
 * @param images Gallery images to compare.
 * @param knownHashes Hashes by file path. Reused, and completed with the new ones.
 * @param isCancelled Returns whether the scan must stop.
 * @param onProgress Called with the number of hashed files and the number of files to hash.
 * @returns Groups sorted by file name.
 */
export async function findDuplicateGroups(
  images: readonly GalleryImageMeta[],
  knownHashes: Map<string, KnownFileHash>,
  isCancelled: () => boolean,
  onProgress: (completed: number, total: number) => void
): Promise<DuplicateGroup[]> {
  const sizes = await Promise.all(images.map((image) => getImageFileSize(image)));
  const imagesBySize = groupBy(images, (_image, index) => sizes[index]);
  imagesBySize.delete(0);
  const candidates = Array.from(imagesBySize).flatMap(([size, group]) => (
    group.length > 1 ? group.map((image) => ({ image, size })) : []
  ));

  const isKnown = ({ image, size }: { image: GalleryImageMeta; size: number }): boolean => {
    const known = knownHashes.get(image.filePath);
    return known?.size === size && known.mtimeMs === image.mtimeMs;
  };
  const unknownCandidates = candidates.filter((candidate) => !isKnown(candidate));
  let completed = 0;
  await processWithConcurrencyLimit(unknownCandidates, 4, async ({ image, size }) => {
    if (isCancelled()) {
      return;
    }

    try {
      const hash = createHash('sha1').update(await fs.readFile(image.filePath)).digest('hex');
      knownHashes.set(image.filePath, { size, mtimeMs: image.mtimeMs, hash });
    } catch {
      // Ignore unreadable files and continue the scan.
      knownHashes.delete(image.filePath);
    }

    completed += 1;
    onProgress(completed, unknownCandidates.length);
  });

  const candidatesByHash = groupBy(candidates.filter(isKnown), ({ image }) => knownHashes.get(image.filePath)?.hash);
  return Array.from(candidatesByHash.values())
    .filter((group) => group.length > 1)
    .sort((left, right) => compareFileNames(left[0].image.name, right[0].image.name))
    .map((group) => {
      const groupImages = group.map(({ image }) => image);
      return {
        thumbnailSrc: groupImages[0].thumbUrl || '',
        fileNames: groupImages.map((image) => image.name),
        filePaths: groupImages.map((image) => image.filePath),
        keptPath: findLikelyOriginal(groupImages).filePath,
        size: group[0].size,
        width: groupImages[0].width,
        height: groupImages[0].height
      };
    });
}

/**
 * Lists the copies that are still identical to the kept file of their group.
 *
 * Files modified since the scan no longer match their known hash, and are left out.
 *
 * @param group Duplicate group.
 * @param knownHashes Hashes by file path.
 * @returns Paths of the copies that can be deleted.
 */
export async function findDeletableCopies(
  group: DuplicateGroup,
  knownHashes: ReadonlyMap<string, KnownFileHash>
): Promise<string[]> {
  const getCurrentHash = async (filePath: string): Promise<string | undefined> => {
    const known = knownHashes.get(filePath);
    const version = await getFileVersionInfo(filePath).catch(() => undefined);
    return known && version?.sizeBytes === known.size && version.mtimeMs === known.mtimeMs ? known.hash : undefined;
  };

  const keptHash = await getCurrentHash(group.keptPath);
  const deletablePaths: string[] = [];
  for (const filePath of group.filePaths) {
    if (filePath !== group.keptPath && keptHash !== undefined && await getCurrentHash(filePath) === keptHash) {
      deletablePaths.push(filePath);
    }
  }
  return deletablePaths;
}

/**
 * Finds the file that is most likely the original: the oldest one, then the one with the shortest
 * name, because copies often keep the date and get a longer name.
 *
 * @param images Identical images.
 * @returns Image to keep.
 */
function findLikelyOriginal(images: readonly GalleryImageMeta[]): GalleryImageMeta {
  return images.reduce((best, image) => (
    (image.mtimeMs - best.mtimeMs || image.name.length - best.name.length) < 0 ? image : best
  ));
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
