/**
 * Image sources displayed by webviews: previews and gallery thumbnails.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { createImagePipeline } from './bmpFile';
import { FileCache } from './fileCache';
import { getDefaultIcoVariantSource, getIcoGalleryItems, toPngDataUri } from './icoFile';
import { type FileVersionInfo, getFileVersionInfo, getLowercaseExtension } from './imageFiles';
import { getSharp } from './sharpLoader';

const dataUriCache = new FileCache<string>(16);
export const galleryThumbnailCache = new FileCache<string>(128);

/**
 * Builds a lightweight gallery thumbnail for one image file.
 *
 * @param filePath Absolute path to the source image.
 * @param fileVersionInfo Optional precomputed file version information.
 * @returns Data URI of the generated thumbnail, or an empty string on fallback.
 */
export async function getGalleryThumbnailSource(
  filePath: string,
  fileVersionInfo?: FileVersionInfo
): Promise<string> {
  const resolvedFileVersion = fileVersionInfo ?? await getFileVersionInfo(filePath);
  const cachedThumbnail = galleryThumbnailCache.get(resolvedFileVersion.key);
  if (cachedThumbnail) {
    return cachedThumbnail;
  }

  const sourceExtension = getLowercaseExtension(filePath);

  // ICO payloads are not always decodable by sharp on every platform/build.
  // Prefer an extracted ICO variant first to keep thumbnails available.
  if (sourceExtension === '.ico') {
    try {
      const icoVariants = await getIcoGalleryItems(filePath);
      if (icoVariants.length > 0) {
        const icoPreviewSource = getDefaultIcoVariantSource(icoVariants);
        galleryThumbnailCache.set(resolvedFileVersion.key, icoPreviewSource);
        return icoPreviewSource;
      }
    } catch {
      // Fall back to standard thumbnail generation below.
    }
  }

  try {
    const sharp = await getSharp();
    const sharpInput = await fs.readFile(filePath);
    const thumbnailBuffer = await createImagePipeline(sharp, sharpInput)
      .rotate()
      .resize({
        width: 320,
        height: 320,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: 72 })
      .toBuffer();

    const thumbnailSource = `data:image/webp;base64,${thumbnailBuffer.toString('base64')}`;
    galleryThumbnailCache.set(resolvedFileVersion.key, thumbnailSource);
    return thumbnailSource;
  } catch {
    if (sourceExtension === '.ico') {
      try {
        const icoBuffer = await fs.readFile(filePath);
        const icoSource = `data:image/x-icon;base64,${icoBuffer.toString('base64')}`;
        galleryThumbnailCache.set(resolvedFileVersion.key, icoSource);
        return icoSource;
      } catch {
        // Ignore fallback errors.
      }
    }

    return '';
  }
}

/**
 * Resolves the image source displayed by a webview.
 *
 * Files the webview can access are streamed by VS Code. Embedding them as data URIs is kept for
 * images the browser cannot display properly and for files outside the folders allowed for the webview.
 *
 * @param webview Webview displaying the image.
 * @param filePath Absolute file path.
 * @param fileVersionInfo Current file version information.
 * @returns Webview URI, or data URI.
 */
export async function getWebviewImageSource(
  webview: vscode.Webview,
  filePath: string,
  fileVersionInfo: FileVersionInfo
): Promise<string> {
  const extension = getLowercaseExtension(filePath);
  const needsConversion = ['.tif', '.tiff', '.heic', '.heif'].includes(extension)
    || (extension === '.webp' && await isWebpRotatedByExif(filePath));

  const fileUri = vscode.Uri.file(filePath);
  if (!needsConversion && isAccessibleFromWebview(webview, fileUri)) {
    // The version makes the browser reload the image once the file has changed.
    const version = `${String(fileVersionInfo.sizeBytes)}-${String(fileVersionInfo.mtimeMs)}`;
    return `${webview.asWebviewUri(fileUri).toString()}?v=${version}`;
  }

  const cachedSource = dataUriCache.get(fileVersionInfo.key);
  if (cachedSource) {
    return cachedSource;
  }

  const fileBuffer = await fs.readFile(filePath);
  const source = needsConversion
    ? toPngDataUri(await (await getSharp())(fileBuffer).autoOrient().png().toBuffer())
    : `data:${resolveImageMimeTypeFromExtension(extension)};base64,${fileBuffer.toString('base64')}`;
  dataUriCache.set(fileVersionInfo.key, source);
  return source;
}

/**
 * Indicates whether a WebP image has an EXIF orientation, which browsers ignore in this format.
 *
 * @param filePath Absolute file path.
 * @returns True when the image must be rotated or mirrored before being displayed.
 */
async function isWebpRotatedByExif(filePath: string): Promise<boolean> {
  const header = Buffer.alloc(21);
  const file = await fs.open(filePath, 'r');
  try {
    await file.read(header, 0, header.length, 0);
  } finally {
    await file.close();
  }
  // Only the extended format announces EXIF data.
  if (header.toString('latin1', 12, 16) !== 'VP8X' || (header[20] & 0x08) === 0) {
    return false;
  }

  const { orientation = 1, pages = 1 } = await (await getSharp())(await fs.readFile(filePath)).metadata();
  return orientation > 1 && pages === 1;
}

/**
 * Indicates whether a webview is allowed to load a file.
 *
 * @param webview Webview loading the file.
 * @param fileUri File to load.
 * @returns True when the file is inside one of the webview resource roots.
 */
function isAccessibleFromWebview(webview: vscode.Webview, fileUri: vscode.Uri): boolean {
  return (webview.options.localResourceRoots ?? []).some((root) => (
    root.scheme === fileUri.scheme && fileUri.fsPath.startsWith(path.join(root.fsPath, path.sep))
  ));
}

/**
 * Resolves the MIME type from an image file extension.
 * @param extension Lowercase extension including leading dot.
 * @returns MIME type used for data URI rendering.
 */
function resolveImageMimeTypeFromExtension(extension: string): string {
  switch (extension) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.bmp':
      return 'image/bmp';
    case '.avif':
      return 'image/avif';
    case '.svg':
      return 'image/svg+xml';
    case '.ico':
      return 'image/x-icon';
    case '.tif':
    case '.tiff':
      return 'image/tiff';
    default:
      return 'application/octet-stream';
  }
}
