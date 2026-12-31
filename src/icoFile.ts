/**
 * ICO parsing and variant extraction.
 */
import * as fs from 'fs/promises';
import { Buffer } from 'buffer';
import { FileCache } from './fileCache';
import { getFileVersionKey } from './imageFiles';
import type { IcoVariantViewModel } from './webview';

export interface IcoImageEntry {
  width: number;
  height: number;
  bitCount: number;
  bytesInResource: number;
  imageOffset: number;
  isPng: boolean;
}

const icoGalleryCache = new FileCache<IcoVariantViewModel[]>(16);

/**
 * Parses the directory entries of an ICO file.
 *
 * @param buffer ICO file content.
 * @returns Parsed icon entries in file order.
 */
export function parseIcoEntries(buffer: Buffer): IcoImageEntry[] {
  if (buffer.length < 6) {
    return [];
  }

  const reserved = buffer.readUInt16LE(0);
  const type = buffer.readUInt16LE(2);
  const count = buffer.readUInt16LE(4);

  if (reserved !== 0 || type !== 1 || count === 0) {
    return [];
  }

  const entries: IcoImageEntry[] = [];
  const directoryOffset = 6;
  const entryLength = 16;

  for (let index = 0; index < count; index += 1) {
    const entryOffset = directoryOffset + index * entryLength;
    if (entryOffset + entryLength > buffer.length) {
      break;
    }

    const widthByte = buffer.readUInt8(entryOffset);
    const heightByte = buffer.readUInt8(entryOffset + 1);
    const bitCount = buffer.readUInt16LE(entryOffset + 6);
    const bytesInResource = buffer.readUInt32LE(entryOffset + 8);
    const imageOffset = buffer.readUInt32LE(entryOffset + 12);

    const imageEndOffset = imageOffset + bytesInResource;
    const imageBuffer = imageOffset < buffer.length && imageEndOffset <= buffer.length
      ? buffer.subarray(imageOffset, imageEndOffset)
      : Buffer.alloc(0);

    entries.push({
      width: widthByte === 0 ? 256 : widthByte,
      height: heightByte === 0 ? 256 : heightByte,
      bitCount,
      bytesInResource,
      imageOffset,
      isPng: isPngBuffer(imageBuffer)
    });
  }

  return entries;
}

/**
 * Builds gallery variants for ICO files when entries contain PNG payloads.
 * @param filePath Absolute ICO file path.
 * @returns Clickable icon variants for webview display.
 */
export async function getIcoGalleryItems(filePath: string): Promise<IcoVariantViewModel[]> {
  const cacheKey = await getFileVersionKey(filePath);
  const cachedGalleryItems = icoGalleryCache.get(cacheKey);
  if (cachedGalleryItems) {
    return cachedGalleryItems;
  }

  const buffer = await fs.readFile(filePath);
  const entries = parseIcoEntries(buffer);

  const variantPromises = entries.map(async (entry, index) => {
    const imageEndOffset = entry.imageOffset + entry.bytesInResource;
    if (!entry.isPng || entry.imageOffset >= buffer.length || imageEndOffset > buffer.length) {
      return undefined;
    }

    const imageBuffer = buffer.subarray(entry.imageOffset, imageEndOffset);
    const label = `${entry.width}x${entry.height}`;

    return {
      id: `ico-variant-${String(index + 1)}`,
      label,
      width: entry.width,
      height: entry.height,
      imageSource: toPngDataUri(imageBuffer)
    } as IcoVariantViewModel;
  });
  const variantsRaw = await Promise.all(variantPromises);
  const variants: IcoVariantViewModel[] = variantsRaw.filter((variant): variant is IcoVariantViewModel => Boolean(variant));

  icoGalleryCache.set(cacheKey, variants);
  return variants;
}

/**
 * Detects whether a buffer starts with a PNG signature.
 * @param buffer Binary payload to inspect.
 * @returns True when buffer contains a PNG image.
 */
function isPngBuffer(buffer: Buffer): boolean {
  if (buffer.length < 8) {
    return false;
  }

  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return pngSignature.every((byte, index) => buffer[index] === byte);
}

/**
 * Converts a PNG buffer to a webview-compatible data URI.
 * @param buffer PNG payload.
 * @returns Data URI string.
 */
export function toPngDataUri(buffer: Buffer): string {
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

/**
 * Chooses the default ICO variant source for initial preview.
 * @param variants Parsed ICO variants.
 * @returns Source URL for the preferred initial variant.
 */
export function getDefaultIcoVariantSource(variants: IcoVariantViewModel[]): string {
  const preferred = variants
    .slice()
    .sort((variantA, variantB) => {
      const areaDifference = variantB.width * variantB.height - variantA.width * variantA.height;
      if (areaDifference !== 0) {
        return areaDifference;
      }

      return variantB.label.localeCompare(variantA.label, undefined, { numeric: true, sensitivity: 'base' });
    })[0];

  return preferred?.imageSource ?? variants[0].imageSource;
}
