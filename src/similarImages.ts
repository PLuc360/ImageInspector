/**
 * Detection of images that look the same: resized, recompressed, converted or framed copies.
 *
 * Images are compared through a very small version of their gallery thumbnail, so original files are
 * not read. Pictures taken one after the other usually differ too much to match.
 */
import { getSharp } from './sharpLoader';

/** Width and height of the compared versions. */
const SIGNATURE_SIZE = 16;
const CHANNELS = 3;
/** Width and height, in signature pixels, of the areas compared one by one. */
const AREA_SIZE = 2;
const AREAS_PER_ROW = SIGNATURE_SIZE / AREA_SIZE;
const AREA_VALUE_COUNT = AREAS_PER_ROW * AREAS_PER_ROW * CHANNELS;

/** Size of the faster decoding, sufficient for images without border. */
const PREVIEW_SIZE = 160;

/** Largest mean difference between copies, out of 255. Recompressed and resized photos stay below 2.7. */
const MAX_MEAN_DIFFERENCE = 3;
/** Largest difference in one area, out of 255: detects a local change, such as another object in the same scene. */
const MAX_AREA_DIFFERENCE = 10;
/** Largest mean difference relative to the contrast, so nearly plain images only match when really close. */
const MAX_CONTRAST_RATIO = 0.12;
/** Largest relative difference between width to height ratios. */
const MAX_RATIO_DIFFERENCE = 0.03;
/** Largest difference between the pixels of a plain border, out of 255. */
const BORDER_TOLERANCE = 16;
/** Smallest share of a line that has the color of the border. */
const BORDER_LINE_SHARE = 0.97;
/** Largest number of nested borders, including their blended edges. */
const MAX_BORDER_PASSES = 8;
/** Smallest share of the width and height that remains without the borders. */
const MIN_CONTENT_SHARE = 0.3;
/** Longest time the comparison runs without letting the extension host handle other events. */
const MAX_BLOCKING_MS = 15;

interface DecodedImage {
  /** RGB values. */
  pixels: Uint8Array;
  width: number;
  height: number;
}

/** Part of a thumbnail, in pixels. */
interface ContentBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Ways to look at an image: entire, and without its plain borders when it has some. */
export type ImageSignature = readonly ImageView[];

/** Small version of an image, used to compare it to others. */
interface ImageView {
  /** Width divided by height, after applying the EXIF orientation. */
  ratio: number;
  /** Mean of all values. */
  mean: number;
  /** Mean distance of the values to the mean color. */
  contrast: number;
  /** RGB values of the small version. */
  pixels: Uint8ClampedArray;
  /** Mean RGB values of each area. */
  areas: Float32Array;
}

/**
 * Computes the signature of an image from its gallery thumbnail.
 *
 * @param thumbnailSource Thumbnail data URI.
 * @returns Image signature.
 */
export async function computeImageSignature(thumbnailSource: string): Promise<ImageSignature> {
  const sharp = await getSharp();
  const thumbnail = Buffer.from(thumbnailSource.slice(thumbnailSource.indexOf(',') + 1), 'base64');
  const { width, height } = await sharp(thumbnail).metadata();
  const decode = async (maxSize: number): Promise<DecodedImage> => {
    const { data, info } = await sharp(thumbnail)
      .resize({ width: maxSize, height: maxSize, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#808080' })
      .toColourspace('srgb')
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { pixels: data, width: info.width, height: info.height };
  };

  const preview = await decode(PREVIEW_SIZE);
  const fullBox = { left: 0, top: 0, width: preview.width, height: preview.height };
  const views = [createView(reduceToSignature(preview, fullBox), width / height)];
  if (findContentBoxes(preview).length > 0) {
    // The position of the content must be precise.
    const image = await decode(Math.max(width, height));
    for (const box of findContentBoxes(image)) {
      views.push(createView(reduceToSignature(image, box), box.width / box.height));
    }
  }
  return views;
}

/**
 * Reduces a part of an image to the signature size, each value being the mean of the area it covers.
 *
 * @param image Decoded image.
 * @param box Part to reduce.
 * @returns RGB values of the small version.
 */
function reduceToSignature({ pixels, width }: DecodedImage, box: ContentBox): Uint8ClampedArray {
  const columns = getCoverage(box.width);
  const rows = getCoverage(box.height);
  const reduced = new Float32Array(SIGNATURE_SIZE * SIGNATURE_SIZE * CHANNELS);
  const reducedRow = new Float32Array(SIGNATURE_SIZE * CHANNELS);
  let reducedSource = -1;
  for (let row = 0; row < rows.sources.length; row += 1) {
    // A row shared by two reduced rows is only reduced once.
    if (rows.sources[row] !== reducedSource) {
      reducedSource = rows.sources[row];
      reducedRow.fill(0);
      const rowOffset = ((box.top + reducedSource) * width + box.left) * CHANNELS;
      for (let column = 0; column < columns.sources.length; column += 1) {
        const source = rowOffset + columns.sources[column] * CHANNELS;
        const target = columns.targets[column] * CHANNELS;
        const weight = columns.weights[column];
        reducedRow[target] += pixels[source] * weight;
        reducedRow[target + 1] += pixels[source + 1] * weight;
        reducedRow[target + 2] += pixels[source + 2] * weight;
      }
    }

    const targetOffset = rows.targets[row] * reducedRow.length;
    for (let index = 0; index < reducedRow.length; index += 1) {
      reduced[targetOffset + index] += reducedRow[index] * rows.weights[row];
    }
  }
  // Rounded: thousands of signatures stay in memory.
  return Uint8ClampedArray.from(reduced);
}

/**
 * Computes how much each pixel of a line counts in the pixels of the reduced line.
 *
 * @param length Number of pixels in the line.
 * @returns Source pixel, reduced pixel and weight, for each pair that overlaps.
 */
function getCoverage(length: number): { sources: number[]; targets: number[]; weights: number[] } {
  const sources: number[] = [];
  const targets: number[] = [];
  const weights: number[] = [];
  const scale = length / SIGNATURE_SIZE;
  for (let target = 0; target < SIGNATURE_SIZE; target += 1) {
    const start = target * scale;
    const end = Math.min(start + scale, length);
    for (let source = Math.floor(start); source < end; source += 1) {
      sources.push(source);
      targets.push(target);
      weights.push((Math.min(end, source + 1) - Math.max(start, source)) / scale);
    }
  }
  return { sources, targets, weights };
}

/**
 * Finds the part of an image inside its plain borders.
 *
 * @param image Decoded image.
 * @returns Possible positions of the content. Empty without border, or when nearly nothing would remain.
 */
function findContentBoxes({ pixels, width, height }: DecodedImage): ContentBox[] {
  let left = 0;
  let top = 0;
  let right = width;
  let bottom = height;

  /**
   * Counts the plain lines of the same color from one side.
   *
   * @param lineCount Number of lines between this side and the opposite one.
   * @param length Number of pixels per line.
   * @param getOffset Returns the position of a pixel in the values.
   * @returns Border thickness.
   */
  const measureBorder = (
    lineCount: number,
    length: number,
    getOffset: (line: number, position: number) => number
  ): number => {
    // The median is not affected by the few pixels that differ from the border.
    const [red, green, blue] = [0, 1, 2].map((channel) => {
      const values = new Uint8Array(length);
      for (let position = 0; position < length; position += 1) {
        values[position] = pixels[getOffset(0, position) + channel];
      }
      return values.sort()[length >> 1];
    });
    let line = 0;
    for (; line < lineCount; line += 1) {
      let matchCount = 0;
      for (let position = 0; position < length; position += 1) {
        const offset = getOffset(line, position);
        if (
          Math.abs(pixels[offset] - red) <= BORDER_TOLERANCE
          && Math.abs(pixels[offset + 1] - green) <= BORDER_TOLERANCE
          && Math.abs(pixels[offset + 2] - blue) <= BORDER_TOLERANCE
        ) {
          matchCount += 1;
        }
      }
      if (matchCount < length * BORDER_LINE_SHARE) {
        break;
      }
    }
    return line;
  };

  const offsetAt = (x: number, y: number): number => (y * width + x) * CHANNELS;
  let borderSize = 0;
  // Borders can be nested, and their edges are blended by the reduction of the thumbnail.
  for (let pass = 0; pass < MAX_BORDER_PASSES; pass += 1) {
    top += measureBorder(bottom - top, right - left, (line, position) => offsetAt(left + position, top + line));
    bottom -= measureBorder(bottom - top, right - left, (line, position) => offsetAt(left + position, bottom - 1 - line));
    if (bottom - top < height * MIN_CONTENT_SHARE) {
      return [];
    }
    left += measureBorder(right - left, bottom - top, (line, position) => offsetAt(left + line, top + position));
    right -= measureBorder(right - left, bottom - top, (line, position) => offsetAt(right - 1 - line, top + position));
    if (right - left < width * MIN_CONTENT_SHARE) {
      return [];
    }

    const newBorderSize = left + top + width - right + height - bottom;
    if (newBorderSize === borderSize) {
      break;
    }
    borderSize = newBorderSize;
  }
  if (borderSize === 0) {
    return [];
  }

  // The first line of the content may be blended with the border: also try without it.
  return [0, 1].map((inset) => {
    const insetLeft = left > 0 ? left + inset : 0;
    const insetTop = top > 0 ? top + inset : 0;
    return {
      left: insetLeft,
      top: insetTop,
      width: (right < width ? right - inset : width) - insetLeft,
      height: (bottom < height ? bottom - inset : height) - insetTop
    };
  }).filter((box) => box.width > 0 && box.height > 0);
}

/**
 * Prepares the values used by the comparison.
 *
 * @param pixels RGB values of the small version.
 * @param ratio Width divided by height.
 * @returns Image view.
 */
function createView(pixels: Uint8ClampedArray, ratio: number): ImageView {
  const areas = new Float32Array(AREA_VALUE_COUNT);
  const channelMeans = [0, 0, 0];
  pixels.forEach((value, index) => {
    const pixelIndex = Math.floor(index / CHANNELS);
    const channel = index % CHANNELS;
    const areaX = Math.floor((pixelIndex % SIGNATURE_SIZE) / AREA_SIZE);
    const areaY = Math.floor(pixelIndex / SIGNATURE_SIZE / AREA_SIZE);
    areas[(areaY * AREAS_PER_ROW + areaX) * CHANNELS + channel] += value / AREA_SIZE ** 2;
    channelMeans[channel] += value / SIGNATURE_SIZE ** 2;
  });

  const contrast = pixels.reduce((sum, value, index) => sum + Math.abs(value - channelMeans[index % CHANNELS]), 0)
    / pixels.length;
  const mean = (channelMeans[0] + channelMeans[1] + channelMeans[2]) / CHANNELS;
  return { ratio, mean, contrast, pixels, areas };
}

/**
 * Indicates whether two images look the same.
 *
 * @param left First signature.
 * @param right Second signature.
 * @returns True when one is likely a resized, recompressed, converted or framed copy of the other.
 */
export function areSimilarImages(left: ImageSignature, right: ImageSignature): boolean {
  return left.some((leftView) => right.some((rightView) => areSimilarViews(leftView, rightView)));
}

/**
 * Indicates whether two views show the same thing.
 *
 * @param left First view.
 * @param right Second view.
 * @returns True when they only differ by details lost in copies.
 */
function areSimilarViews(left: ImageView, right: ImageView): boolean {
  if (Math.abs(left.ratio / right.ratio - 1) > MAX_RATIO_DIFFERENCE) {
    return false;
  }

  const maxMeanDifference = Math.min(
    MAX_MEAN_DIFFERENCE,
    Math.max(left.contrast, right.contrast) * MAX_CONTRAST_RATIO
  );
  // The difference between area means never exceeds the one between pixels, and is faster to compute.
  let areaSum = 0;
  for (let index = 0; index < AREA_VALUE_COUNT; index += 1) {
    const difference = Math.abs(left.areas[index] - right.areas[index]);
    areaSum += difference;
    if (difference > MAX_AREA_DIFFERENCE || areaSum > maxMeanDifference * AREA_VALUE_COUNT) {
      return false;
    }
  }

  let pixelSum = 0;
  for (let index = 0; index < left.pixels.length; index += 1) {
    pixelSum += Math.abs(left.pixels[index] - right.pixels[index]);
  }
  return pixelSum <= maxMeanDifference * left.pixels.length;
}

/**
 * Groups items around the first ones they look like, so every item matches the first of its group.
 *
 * @param items Items to group, the preferred ones first.
 * @param getSignature Returns the signature of one item.
 * @param isCancelled Returns whether the work must stop.
 * @returns Groups of at least two items.
 */
export async function groupSimilarImages<T>(
  items: readonly T[],
  getSignature: (item: T) => ImageSignature,
  isCancelled: () => boolean
): Promise<T[][]> {
  // Similar views have close means, so each one is only compared to its neighbors.
  const sorted = items
    .flatMap((item, rank) => getSignature(item).map((view) => ({ rank, view })))
    .sort((left, right) => left.view.mean - right.view.mean);
  const neighbors = new Map<number, Set<number>>();
  const addNeighbor = (rank: number, neighborRank: number): void => {
    const ranks = neighbors.get(rank);
    if (ranks) {
      ranks.add(neighborRank);
    } else {
      neighbors.set(rank, new Set([neighborRank]));
    }
  };

  let startedAt = Date.now();
  for (let index = 0; index < sorted.length; index += 1) {
    const { rank, view } = sorted[index];
    const maxMean = view.mean + MAX_MEAN_DIFFERENCE;
    for (let next = index + 1; next < sorted.length && sorted[next].view.mean <= maxMean; next += 1) {
      if (sorted[next].rank !== rank && areSimilarViews(view, sorted[next].view)) {
        addNeighbor(rank, sorted[next].rank);
        addNeighbor(sorted[next].rank, rank);
      }
    }

    if (Date.now() - startedAt > MAX_BLOCKING_MS) {
      await new Promise((resolve) => setImmediate(resolve));
      if (isCancelled()) {
        return [];
      }
      startedAt = Date.now();
    }
  }

  const groupedRanks = new Set<number>();
  const groups: T[][] = [];
  for (const rank of Array.from(neighbors.keys()).sort((left, right) => left - right)) {
    if (groupedRanks.has(rank)) {
      continue;
    }

    const members = Array.from(neighbors.get(rank) ?? []).filter((member) => !groupedRanks.has(member));
    groupedRanks.add(rank);
    members.forEach((member) => groupedRanks.add(member));
    if (members.length > 0) {
      groups.push([items[rank], ...members.map((member) => items[member])]);
    }
  }
  return groups;
}
