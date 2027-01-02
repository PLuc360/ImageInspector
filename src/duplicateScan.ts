/**
 * Detection of identical files and similar images in a gallery.
 */
import * as fs from 'fs/promises';
import { createHash } from 'node:crypto';
import { processWithConcurrencyLimit } from './concurrency';
import type { GalleryImageMeta } from './galleryCache';
import { compareFileNames, getFileVersionInfo } from './imageFiles';
import { computeImageSignature, groupSimilarImages, type ImageSignature } from './similarImages';

const HASH_CONCURRENCY = 4;
const SIGNATURE_CONCURRENCY = 8;

/** File of a group, as it was when compared. */
export interface DuplicateFile {
  name: string;
  /** Subfolder relative to the gallery, empty for its own files. */
  folder: string;
  path: string;
  /** Empty for the files that look exactly like the first one. */
  thumbnailSrc: string;
  size: number;
  mtimeMs: number;
  width: number;
  height: number;
}

export interface DuplicateGroup {
  files: DuplicateFile[];
}

/** Value computed from a file, valid while its size and modification date do not change. */
export interface KnownFileValue<T> {
  size: number;
  mtimeMs: number;
  value: T;
}

/** Image to compare, with its size even when its metadata is still loading. */
interface Candidate {
  image: GalleryImageMeta;
  size: number;
}

/** Called with the number of processed files and the number of files to process. */
type ProgressCallback = (completed: number, total: number) => void;

/**
 * Finds groups of identical files.
 *
 * Files are first grouped by size, then only files sharing their size are hashed.
 *
 * @param images Gallery images to compare.
 * @param knownHashes Hashes by file path. Reused, and completed with the new ones.
 * @param isCancelled Returns whether the scan must stop.
 * @param onProgress Receives the progress.
 * @returns Groups sorted by file name.
 */
export async function findIdenticalGroups(
  images: readonly GalleryImageMeta[],
  knownHashes: Map<string, KnownFileValue<string>>,
  isCancelled: () => boolean,
  onProgress: ProgressCallback
): Promise<DuplicateGroup[]> {
  const sizes = await Promise.all(images.map((image) => getImageFileSize(image)));
  const imagesBySize = groupBy(images, (_image, index) => sizes[index]);
  imagesBySize.delete(0);
  const candidates = Array.from(imagesBySize).flatMap(([size, group]) => (
    group.length > 1 ? group.map((image) => ({ image, size })) : []
  ));

  const hashedCandidates = await resolveKnownValues(
    candidates,
    knownHashes,
    HASH_CONCURRENCY,
    async ({ filePath }) => createHash('sha1').update(await fs.readFile(filePath)).digest('hex'),
    isCancelled,
    onProgress
  );
  const candidatesByHash = groupBy(hashedCandidates, ({ image }) => knownHashes.get(image.filePath)?.value);
  return sortGroups(Array.from(candidatesByHash.values())
    .filter((group) => group.length > 1)
    .map((group) => ({
      files: group.map((candidate, index) => createFile(candidate, index === 0))
    })));
}

/**
 * Finds groups of images that look the same.
 *
 * @param images Gallery images to compare. Those without a thumbnail are ignored.
 * @param knownSignatures Signatures by file path. Reused, and completed with the new ones.
 * @param isCancelled Returns whether the scan must stop.
 * @param onProgress Receives the progress.
 * @returns Groups sorted by file name.
 */
export async function findSimilarGroups(
  images: readonly GalleryImageMeta[],
  knownSignatures: Map<string, KnownFileValue<ImageSignature>>,
  isCancelled: () => boolean,
  onProgress: ProgressCallback
): Promise<DuplicateGroup[]> {
  const candidates = await resolveKnownValues(
    images.filter((image) => image.thumbUrl).map((image) => ({ image, size: image.size })),
    knownSignatures,
    SIGNATURE_CONCURRENCY,
    ({ thumbUrl }) => computeImageSignature(thumbUrl ?? ''),
    isCancelled,
    onProgress
  );
  if (isCancelled()) {
    return [];
  }

  const signedCandidates = candidates.flatMap((candidate) => {
    const signature = knownSignatures.get(candidate.image.filePath)?.value;
    return signature ? [{ ...candidate, signature }] : [];
  });
  // Groups are formed around their likely original: the largest image, then the oldest one.
  signedCandidates.sort((left, right) => (
    right.image.width * right.image.height - left.image.width * left.image.height
    || right.size - left.size
    || left.image.mtimeMs - right.image.mtimeMs
    || left.image.name.length - right.image.name.length
  ));
  const groups = await groupSimilarImages(signedCandidates, ({ signature }) => signature, isCancelled);
  return sortGroups(groups.map((group) => ({
    files: group
      .map((candidate) => createFile(candidate, true))
      .sort((left, right) => compareFileNames(left.name, right.name))
  })));
}

/**
 * Lists the selected files of a group that can be deleted: those that did not change since the scan.
 *
 * Unless the whole group is selected, one of the other files must also be unchanged, so a copy always remains.
 *
 * @param group Duplicate group.
 * @param selectedPaths Files to delete, in any group.
 * @returns Paths of the files that can be deleted.
 */
export async function findDeletableFiles(group: DuplicateGroup, selectedPaths: ReadonlySet<string>): Promise<string[]> {
  const unchangedPaths: string[] = [];
  for (const { path: filePath, size, mtimeMs } of group.files) {
    const version = await getFileVersionInfo(filePath).catch(() => undefined);
    if (version?.sizeBytes === size && version.mtimeMs === mtimeMs) {
      unchangedPaths.push(filePath);
    }
  }
  const deletablePaths = unchangedPaths.filter((filePath) => selectedPaths.has(filePath));
  return isFullySelected(group, selectedPaths) || deletablePaths.length < unchangedPaths.length ? deletablePaths : [];
}

/**
 * Returns whether deleting the selection would leave no file of a group.
 *
 * @param group Duplicate group.
 * @param selectedPaths Selected files, in any group.
 * @returns True when every file is selected.
 */
export function isFullySelected(group: DuplicateGroup, selectedPaths: ReadonlySet<string>): boolean {
  return group.files.every((file) => selectedPaths.has(file.path));
}

/**
 * Computes the missing or outdated values of some files.
 *
 * @param candidates Files that need a value.
 * @param knownValues Values by file path, completed with the new ones.
 * @param concurrency Maximum number of parallel computations.
 * @param compute Computes the value of one image.
 * @param isCancelled Returns whether the work must stop.
 * @param onProgress Receives the progress.
 * @returns Files with a current value: unreadable ones are left out.
 */
async function resolveKnownValues<T>(
  candidates: readonly Candidate[],
  knownValues: Map<string, KnownFileValue<T>>,
  concurrency: number,
  compute: (image: GalleryImageMeta) => Promise<T>,
  isCancelled: () => boolean,
  onProgress: ProgressCallback
): Promise<Candidate[]> {
  const isKnown = ({ image, size }: Candidate): boolean => {
    const known = knownValues.get(image.filePath);
    return known?.size === size && known.mtimeMs === image.mtimeMs;
  };
  const unknownCandidates = candidates.filter((candidate) => !isKnown(candidate));
  let completed = 0;
  await processWithConcurrencyLimit(unknownCandidates, concurrency, async ({ image, size }) => {
    if (isCancelled()) {
      return;
    }

    try {
      knownValues.set(image.filePath, { size, mtimeMs: image.mtimeMs, value: await compute(image) });
    } catch {
      // Ignore unreadable files and continue the scan.
      knownValues.delete(image.filePath);
    }

    completed += 1;
    onProgress(completed, unknownCandidates.length);
  });
  return candidates.filter(isKnown);
}

/**
 * Describes a file for the duplicate panel.
 *
 * @param candidate Compared image.
 * @param hasThumbnail Whether the panel needs its thumbnail.
 * @returns File description.
 */
function createFile({ image, size }: Candidate, hasThumbnail: boolean): DuplicateFile {
  const { name, folder = '', filePath, thumbUrl, mtimeMs, width, height } = image;
  return { name, folder, path: filePath, thumbnailSrc: hasThumbnail ? thumbUrl ?? '' : '', size, mtimeMs, width, height };
}

/**
 * Sorts groups by the name of their first file.
 *
 * @param groups Groups to sort.
 * @returns Same array, sorted.
 */
function sortGroups(groups: DuplicateGroup[]): DuplicateGroup[] {
  return groups.sort((left, right) => compareFileNames(left.files[0].name, right.files[0].name));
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
