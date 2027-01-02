/**
 * Raster image editing helpers (rotate, mirror, crop) that preserve quality and metadata.
 *
 * This module does not depend on the VS Code API so it can be exercised on its own.
 */
import type { Metadata, Sharp } from 'sharp';
import { decodeBmp, encodeBmp, isBmpFile } from './bmpFile';

type SharpModule = typeof import('sharp').default;

export type RotationDirection = 'left' | 'right';
export type MirrorAxis = 'horizontal' | 'vertical';

export interface CropBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type ImageEditOperation =
  | { kind: 'rotate'; direction: RotationDirection }
  | { kind: 'mirror'; axis: MirrorAxis }
  | { kind: 'crop'; bounds: CropBounds };

/** Quality used when a lossy format has to be encoded again. */
const LOSSY_REENCODE_QUALITY = 95;

/** Color spaces that sharp would otherwise convert to 8-bit sRGB on output. */
const PRESERVED_COLOR_SPACES = new Set(['cmyk', 'rgb16', 'grey16', 'b-w']);

/**
 * Applies one edit operation to encoded image bytes, keeping the source format.
 *
 * Crop bounds are expressed in displayed pixels, meaning after the EXIF orientation is applied.
 *
 * @param sharp Loaded sharp module.
 * @param sourceBuffer Encoded source image.
 * @param operation Requested edit operation.
 * @returns Encoded edited image.
 */
export async function editRasterImage(
  sharp: SharpModule,
  sourceBuffer: Buffer,
  operation: ImageEditOperation
): Promise<Buffer> {
  if (isBmpFile(sourceBuffer)) {
    const { pixels, width, height, channels, pixelsPerMeter } = decodeBmp(sourceBuffer);
    const { data, info } = await applyOperation(sharp(pixels, { raw: { width, height, channels } }), operation)
      .raw()
      .toBuffer({ resolveWithObject: true });
    return encodeBmp({
      width: info.width,
      height: info.height,
      channels,
      pixels: data,
      pixelsPerMeter
    });
  }

  const metadata = await sharp(sourceBuffer).metadata();
  const pageCount = metadata.pages ?? 1;

  if (pageCount > 1) {
    return editMultiPageImage(sharp, sourceBuffer, metadata, pageCount, operation);
  }

  let pipeline = applyOperation(sharp(sourceBuffer).autoOrient(), operation).keepMetadata();
  if (metadata.space && PRESERVED_COLOR_SPACES.has(metadata.space)) {
    pipeline = pipeline.toColourspace(metadata.space);
  }

  return applyOutputFormat(pipeline, metadata, sourceBuffer).toBuffer();
}

/**
 * Edits every page separately, then joins them again.
 *
 * Sharp handles an animation as one tall image: it refuses quarter turns, and a vertical flip
 * would also reverse the order of the frames.
 *
 * @param sharp Loaded sharp module.
 * @param sourceBuffer Encoded source image.
 * @param metadata Source image metadata.
 * @param pageCount Number of pages in the source image.
 * @param operation Requested edit operation.
 * @returns Encoded edited image.
 */
async function editMultiPageImage(
  sharp: SharpModule,
  sourceBuffer: Buffer,
  metadata: Metadata,
  pageCount: number,
  operation: ImageEditOperation
): Promise<Buffer> {
  const pages: Buffer[] = [];
  for (let page = 0; page < pageCount; page += 1) {
    const pagePipeline = applyOperation(sharp(sourceBuffer, { page }).autoOrient(), operation);
    pages.push(await pagePipeline.png({ compressionLevel: 1 }).toBuffer());
  }

  const joinedPipeline = sharp(pages, { join: { animated: true } });
  return applyOutputFormat(joinedPipeline, metadata, sourceBuffer).toBuffer();
}

/**
 * Adds one edit operation to a sharp pipeline.
 *
 * @param pipeline Source pipeline.
 * @param operation Requested edit operation.
 * @returns Pipeline including the operation.
 */
function applyOperation(pipeline: Sharp, operation: ImageEditOperation): Sharp {
  switch (operation.kind) {
    case 'rotate':
      return pipeline.rotate(operation.direction === 'left' ? -90 : 90);
    case 'mirror':
      return operation.axis === 'horizontal' ? pipeline.flop() : pipeline.flip();
    case 'crop':
      return pipeline.extract(operation.bounds);
  }
}

/**
 * Selects encoder options that keep the source format and lose as little quality as possible.
 *
 * @param pipeline Pipeline to encode.
 * @param metadata Source image metadata.
 * @param sourceBuffer Encoded source image.
 * @returns Pipeline configured with an output format.
 */
function applyOutputFormat(pipeline: Sharp, metadata: Metadata, sourceBuffer: Buffer): Sharp {
  const animationOptions = {
    ...(metadata.delay ? { delay: metadata.delay } : {}),
    ...(metadata.loop !== undefined ? { loop: metadata.loop } : {})
  };

  switch (metadata.format) {
    case 'jpeg':
      return pipeline.jpeg({
        quality: LOSSY_REENCODE_QUALITY,
        // Full chroma avoids the color loss that builds up over successive edits.
        chromaSubsampling: '4:4:4',
        progressive: metadata.isProgressive === true
      });
    case 'png':
      return pipeline.png({ progressive: metadata.isProgressive === true });
    case 'webp':
      return pipeline.webp({
        ...animationOptions,
        ...(isLosslessWebp(sourceBuffer) ? { lossless: true, exact: true } : { quality: LOSSY_REENCODE_QUALITY })
      });
    case 'gif':
      return pipeline.gif({ ...animationOptions, dither: 0 });
    case 'tiff':
      // Sharp defaults to lossy JPEG compression for TIFF.
      return pipeline.tiff({ compression: 'lzw', predictor: 'horizontal' });
    case 'heif':
      return pipeline.avif({ quality: LOSSY_REENCODE_QUALITY });
    default:
      throw new Error(`Editing ${metadata.format ?? 'this type of'} images is not supported.`);
  }
}

/**
 * Indicates whether WebP image data is stored losslessly.
 *
 * @param buffer Encoded WebP image.
 * @returns True when the first image chunk uses the lossless bitstream.
 */
export function isLosslessWebp(buffer: Buffer): boolean {
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkType = buffer.toString('latin1', offset, offset + 4);
    if (chunkType === 'VP8L') {
      return true;
    }

    if (chunkType === 'VP8 ') {
      return false;
    }

    // Frame chunks wrap image chunks behind a 16-byte frame header.
    const chunkSize = buffer.readUInt32LE(offset + 4);
    offset += chunkType === 'ANMF' ? 24 : 8 + chunkSize + (chunkSize % 2);
  }

  return false;
}
