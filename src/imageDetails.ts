/**
 * Extraction of the metadata shown for one image.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import { readExifSummary } from './exif';
import { FileCache } from './fileCache';
import { parseIcoEntries } from './icoFile';
import { type FileVersionInfo, formatBytes, getFileVersionInfo, getLowercaseExtension } from './imageFiles';
import { getSharp } from './sharpLoader';
import type { ImageDetailsViewModel } from './webview';

const imageDetailsCache = new FileCache<ImageDetailsViewModel>(32);

/**
 * Extracts metadata from an image.
 * @param filePath Absolute file system path.
 * @returns Consolidated image details.
 */
export async function getImageDetails(
  filePath: string,
  fileVersionInfo?: FileVersionInfo
): Promise<ImageDetailsViewModel> {
  const resolvedFileVersion = fileVersionInfo ?? await getFileVersionInfo(filePath);
  const cachedDetails = imageDetailsCache.get(resolvedFileVersion.key);
  if (cachedDetails) {
    return cachedDetails;
  }

  try {
    const sharp = await getSharp();
    const sharpInput = await fs.readFile(filePath);
    const metadata = await sharp(sharpInput).metadata();

    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;

    const details: ImageDetailsViewModel = {
      fileName: path.basename(filePath),
      absolutePath: filePath,
      sizeBytes: resolvedFileVersion.sizeBytes,
      sizeText: formatBytes(resolvedFileVersion.sizeBytes),
      width,
      height,
      megapixels: ((width * height) / 1_000_000).toFixed(2),
      format: metadata.format?.toUpperCase() ?? 'Unknown',
      space: metadata.space ?? 'Unknown',
      channels: metadata.channels ?? 0,
      hasAlpha: Boolean(metadata.hasAlpha),
      density: metadata.density,
      exif: readExifSummary(metadata.exif)
    };

    imageDetailsCache.set(resolvedFileVersion.key, details);
    return details;
  } catch (error) {
    const extension = getLowercaseExtension(filePath);
    if (extension !== '.ico') {
      throw error;
    }

    // Extract the main variant.
    const buffer = await fs.readFile(filePath);
    const entries = parseIcoEntries(buffer);
    const primaryEntry = entries.slice().sort((a, b) => (b.width * b.height - a.width * a.height) || (b.bitCount - a.bitCount))[0];
    const width = primaryEntry?.width ?? 0;
    const height = primaryEntry?.height ?? 0;
    const estimatedChannels = Math.max(1, Math.ceil((primaryEntry?.bitCount ?? 0) / 8));

    const details: ImageDetailsViewModel = {
      fileName: path.basename(filePath),
      absolutePath: filePath,
      sizeBytes: resolvedFileVersion.sizeBytes,
      sizeText: formatBytes(resolvedFileVersion.sizeBytes),
      width,
      height,
      megapixels: ((width * height) / 1_000_000).toFixed(2),
      format: 'ICO',
      space: 'Unknown',
      channels: estimatedChannels,
      hasAlpha: (primaryEntry?.bitCount ?? 0) >= 32,
      density: undefined
    };

    imageDetailsCache.set(resolvedFileVersion.key, details);
    return details;
  }
}
