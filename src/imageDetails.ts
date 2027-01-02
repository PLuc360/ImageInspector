/**
 * Extraction of the metadata shown for one image.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import type { Metadata } from 'sharp';
import { decodeBmp, isBmpFile } from './bmpFile';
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
    const fileContent = await fs.readFile(filePath);
    const metadata = isBmpFile(fileContent)
      ? getBmpMetadata(fileContent)
      : await (await getSharp())(fileContent).metadata();

    // Dimensions of the displayed image: the EXIF orientation can swap the stored ones.
    const { width, height } = metadata.autoOrient;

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

/**
 * Describes a BMP image the way sharp describes the other formats.
 *
 * @param buffer BMP file content.
 * @returns Image metadata.
 */
function getBmpMetadata(
  buffer: Buffer
): Pick<Metadata, 'autoOrient' | 'format' | 'space' | 'channels' | 'hasAlpha' | 'density' | 'exif'> {
  const { width, height, channels, pixelsPerMeter } = decodeBmp(buffer);
  return {
    autoOrient: { width, height },
    format: 'bmp' as Metadata['format'],
    space: 'srgb',
    channels,
    hasAlpha: channels === 4,
    density: pixelsPerMeter > 0 ? Math.round(pixelsPerMeter * 0.0254) : undefined
  };
}
