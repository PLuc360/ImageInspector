/**
 * BMP reading and writing: sharp does not support this format.
 */
import type { Sharp } from 'sharp';

type SharpModule = typeof import('sharp').default;

const FILE_HEADER_SIZE = 14;
const CORE_HEADER_SIZE = 12;
const INFO_HEADER_SIZE = 40;
/** Header holding the channel masks, needed to store the transparency. */
const V4_HEADER_SIZE = 108;
const SRGB_COLOR_SPACE = 0x73524742;
/** Same limit as sharp, so a damaged header cannot request a huge amount of memory. */
const MAX_PIXEL_COUNT = 0x3FFF * 0x3FFF;

const COMPRESSION_NONE = 0;
const COMPRESSION_RLE8 = 1;
const COMPRESSION_RLE4 = 2;
const COMPRESSION_BIT_FIELDS = 3;
const COMPRESSION_ALPHA_BIT_FIELDS = 6;

/** Decoded image, stored from top to bottom. */
export interface BmpImage {
  width: number;
  height: number;
  /** 3 for RGB, 4 for RGBA. */
  channels: 3 | 4;
  pixels: Buffer;
  /** Horizontal resolution in pixels per meter, 0 when unknown. */
  pixelsPerMeter: number;
}

interface BmpHeader {
  width: number;
  height: number;
  isTopDown: boolean;
  bitCount: number;
  compression: number;
  pixelsPerMeter: number;
  /** Red, green, blue and alpha masks of 16 and 32-bit pixels. */
  masks: readonly number[];
  paletteOffset: number;
  paletteEntrySize: 3 | 4;
  paletteLength: number;
  pixelOffset: number;
}

/**
 * Indicates whether a file is a BMP image, whatever its extension.
 *
 * @param buffer File content.
 * @returns True when the file has a BMP header.
 */
export function isBmpFile(buffer: Buffer): boolean {
  return buffer.length >= FILE_HEADER_SIZE + CORE_HEADER_SIZE && buffer.toString('latin1', 0, 2) === 'BM';
}

/**
 * Creates a sharp pipeline for any supported image, including BMP files.
 *
 * @param sharp Loaded sharp module.
 * @param buffer File content.
 * @returns Pipeline reading the image.
 */
export function createImagePipeline(sharp: SharpModule, buffer: Buffer): Sharp {
  if (!isBmpFile(buffer)) {
    return sharp(buffer);
  }

  const { pixels, width, height, channels } = decodeBmp(buffer);
  return sharp(pixels, { raw: { width, height, channels } });
}

/**
 * Decodes a BMP file.
 *
 * @param buffer File content.
 * @returns Decoded image.
 */
export function decodeBmp(buffer: Buffer): BmpImage {
  const header = readBmpHeader(buffer);
  const { width, height, bitCount, compression, pixelsPerMeter } = header;
  const isIndexed = bitCount <= 8;
  const hasAlpha = !isIndexed && header.masks[3] !== 0;
  const channels = hasAlpha ? 4 : 3;
  const pixels = Buffer.alloc(width * height * channels);

  if (compression === COMPRESSION_RLE8 || compression === COMPRESSION_RLE4) {
    copyIndexedPixels(header, readPalette(buffer, header), decodeRunLengths(buffer, header), width, 8, pixels);
  } else {
    const rowSize = Math.ceil((width * bitCount) / 32) * 4;
    const source = buffer.subarray(header.pixelOffset);
    if (isIndexed) {
      copyIndexedPixels(header, readPalette(buffer, header), source, rowSize, bitCount, pixels);
    } else if (bitCount === 24) {
      copyTrueColorPixels(header, source, rowSize, pixels);
    } else {
      copyMaskedPixels(header, source, rowSize, channels, pixels);
    }
  }
  return { width, height, channels, pixels, pixelsPerMeter };
}

/**
 * Encodes an image as an uncompressed BMP file: 24-bit, or 32-bit when it has transparency.
 *
 * @param image Image to encode.
 * @returns File content.
 */
export function encodeBmp({ width, height, channels, pixels, pixelsPerMeter }: BmpImage): Buffer {
  const headerSize = channels === 4 ? V4_HEADER_SIZE : INFO_HEADER_SIZE;
  const pixelOffset = FILE_HEADER_SIZE + headerSize;
  const rowSize = Math.ceil((width * channels) / 4) * 4;
  const buffer = Buffer.alloc(pixelOffset + rowSize * height);
  buffer.write('BM', 0, 'latin1');
  buffer.writeUInt32LE(buffer.length, 2);
  buffer.writeUInt32LE(pixelOffset, 10);
  buffer.writeUInt32LE(headerSize, 14);
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(height, 22);
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(channels * 8, 28);
  buffer.writeUInt32LE(channels === 4 ? COMPRESSION_BIT_FIELDS : COMPRESSION_NONE, 30);
  buffer.writeUInt32LE(rowSize * height, 34);
  buffer.writeInt32LE(pixelsPerMeter, 38);
  buffer.writeInt32LE(pixelsPerMeter, 42);
  if (channels === 4) {
    [0xFF0000, 0xFF00, 0xFF, 0xFF000000].forEach((mask, index) => buffer.writeUInt32LE(mask, 54 + index * 4));
    buffer.writeUInt32LE(SRGB_COLOR_SPACE, 70);
  }

  let source = 0;
  for (let row = height - 1; row >= 0; row -= 1) {
    let target = pixelOffset + row * rowSize;
    for (let column = 0; column < width; column += 1) {
      buffer[target] = pixels[source + 2];
      buffer[target + 1] = pixels[source + 1];
      buffer[target + 2] = pixels[source];
      if (channels === 4) {
        buffer[target + 3] = pixels[source + 3];
      }
      source += channels;
      target += channels;
    }
  }
  return buffer;
}

/**
 * Reads and validates the headers of a BMP file.
 *
 * @param buffer File content.
 * @returns Image description.
 */
function readBmpHeader(buffer: Buffer): BmpHeader {
  const headerSize = buffer.readUInt32LE(14);
  const isCoreHeader = headerSize === CORE_HEADER_SIZE;
  if (!isCoreHeader && (headerSize < INFO_HEADER_SIZE || buffer.length < FILE_HEADER_SIZE + headerSize)) {
    throw new Error('The BMP header is not supported.');
  }

  const width = isCoreHeader ? buffer.readUInt16LE(18) : buffer.readInt32LE(18);
  const signedHeight = isCoreHeader ? buffer.readUInt16LE(20) : buffer.readInt32LE(22);
  const height = Math.abs(signedHeight);
  const bitCount = buffer.readUInt16LE(isCoreHeader ? 24 : 28);
  const compression = isCoreHeader ? COMPRESSION_NONE : buffer.readUInt32LE(30);
  if (width <= 0 || height === 0 || width * height > MAX_PIXEL_COUNT) {
    throw new Error('The BMP dimensions are not valid.');
  }

  const hasBitFields = compression === COMPRESSION_BIT_FIELDS || compression === COMPRESSION_ALPHA_BIT_FIELDS;
  const isSupported = compression === COMPRESSION_NONE
    ? [1, 2, 4, 8, 16, 24, 32].includes(bitCount)
    : (compression === COMPRESSION_RLE8 && bitCount === 8)
      || (compression === COMPRESSION_RLE4 && bitCount === 4)
      || (hasBitFields && (bitCount === 16 || bitCount === 32));
  if (!isSupported) {
    throw new Error(`This BMP encoding is not supported (compression ${String(compression)}, ${String(bitCount)} bits).`);
  }

  let masks = bitCount === 16 ? [0x7C00, 0x3E0, 0x1F, 0] : [0xFF0000, 0xFF00, 0xFF, 0];
  if (hasBitFields) {
    // The masks are inside the header or right after it, depending on its version, at the same position.
    const maskCount = headerSize >= 56 || compression === COMPRESSION_ALPHA_BIT_FIELDS ? 4 : 3;
    masks = [0, 1, 2, 3].map((index) => (index < maskCount ? buffer.readUInt32LE(54 + index * 4) : 0));
  }

  const paletteOffset = FILE_HEADER_SIZE + headerSize;
  const usedColorCount = isCoreHeader ? 0 : buffer.readUInt32LE(46);
  const maxPaletteLength = bitCount <= 8 ? 2 ** bitCount : 0;
  return {
    width,
    height,
    isTopDown: signedHeight < 0,
    bitCount,
    compression,
    pixelsPerMeter: isCoreHeader ? 0 : Math.max(0, buffer.readInt32LE(38)),
    masks,
    paletteOffset,
    paletteEntrySize: isCoreHeader ? 3 : 4,
    paletteLength: usedColorCount > 0 ? Math.min(usedColorCount, maxPaletteLength) : maxPaletteLength,
    pixelOffset: buffer.readUInt32LE(10)
  };
}

/**
 * Reads the palette of an indexed image.
 *
 * @param buffer File content.
 * @param header Image description.
 * @returns RGB values of 256 colors, the missing ones being black.
 */
function readPalette(buffer: Buffer, { paletteOffset, paletteEntrySize, paletteLength }: BmpHeader): Uint8Array {
  const palette = new Uint8Array(256 * 3);
  for (let index = 0; index < paletteLength; index += 1) {
    const offset = paletteOffset + index * paletteEntrySize;
    palette[index * 3] = buffer[offset + 2] ?? 0;
    palette[index * 3 + 1] = buffer[offset + 1] ?? 0;
    palette[index * 3 + 2] = buffer[offset] ?? 0;
  }
  return palette;
}

/**
 * Expands run-length encoded pixels.
 *
 * @param buffer File content.
 * @param header Image description.
 * @returns One palette index per byte, in the row order of the file.
 */
function decodeRunLengths(buffer: Buffer, { width, height, bitCount, pixelOffset }: BmpHeader): Uint8Array {
  const indexes = new Uint8Array(width * height);
  let column = 0;
  let row = 0;
  let offset = pixelOffset;
  const writeIndex = (index: number): void => {
    if (column < width && row < height) {
      indexes[row * width + column] = index;
    }
    column += 1;
  };
  /** Reads the pixel at a position of a list of pixels, two pixels sharing a byte with 4 bits. */
  const readIndex = (start: number, position: number): number => {
    if (bitCount === 8) {
      return buffer[start + position] ?? 0;
    }
    const pair = buffer[start + (position >> 1)] ?? 0;
    return position % 2 === 0 ? pair >> 4 : pair & 15;
  };

  while (offset + 1 < buffer.length && row < height) {
    const count = buffer[offset];
    const value = buffer[offset + 1];
    offset += 2;
    if (count > 0) {
      for (let position = 0; position < count; position += 1) {
        writeIndex(readIndex(offset - 1, bitCount === 8 ? 0 : position % 2));
      }
    } else if (value === 0) {
      column = 0;
      row += 1;
    } else if (value === 1) {
      break;
    } else if (value === 2) {
      column += buffer[offset] ?? 0;
      row += buffer[offset + 1] ?? 0;
      offset += 2;
    } else {
      for (let position = 0; position < value; position += 1) {
        writeIndex(readIndex(offset, position));
      }
      // Lists of pixels are padded to 16 bits.
      offset += Math.ceil((value * bitCount) / 16) * 2;
    }
  }
  return indexes;
}

/**
 * Finds the position in the file of a displayed row.
 *
 * @param header Image description.
 * @param row Row, from the top.
 * @returns Row, in the order of the file.
 */
function getStoredRow({ height, isTopDown }: BmpHeader, row: number): number {
  return isTopDown ? row : height - 1 - row;
}

/**
 * Converts palette indexes to RGB pixels.
 *
 * @param header Image description.
 * @param palette RGB values of the palette.
 * @param source Stored rows.
 * @param rowSize Size of a stored row in bytes.
 * @param bitCount Number of bits per index.
 * @param pixels Converted pixels.
 */
function copyIndexedPixels(
  header: BmpHeader,
  palette: Uint8Array,
  source: Uint8Array,
  rowSize: number,
  bitCount: number,
  pixels: Buffer
): void {
  const indexMask = 2 ** bitCount - 1;
  const pixelsPerByte = 8 / bitCount;
  let target = 0;
  for (let row = 0; row < header.height; row += 1) {
    const rowOffset = getStoredRow(header, row) * rowSize;
    for (let column = 0; column < header.width; column += 1) {
      const byte = source[rowOffset + Math.floor(column / pixelsPerByte)] ?? 0;
      const shift = 8 - bitCount * ((column % pixelsPerByte) + 1);
      const color = ((byte >> shift) & indexMask) * 3;
      pixels[target] = palette[color];
      pixels[target + 1] = palette[color + 1];
      pixels[target + 2] = palette[color + 2];
      target += 3;
    }
  }
}

/**
 * Converts 24-bit pixels to RGB.
 *
 * @param header Image description.
 * @param source Stored rows.
 * @param rowSize Size of a stored row in bytes.
 * @param pixels Converted pixels.
 */
function copyTrueColorPixels(header: BmpHeader, source: Buffer, rowSize: number, pixels: Buffer): void {
  let target = 0;
  for (let row = 0; row < header.height; row += 1) {
    let offset = getStoredRow(header, row) * rowSize;
    for (let column = 0; column < header.width; column += 1) {
      pixels[target] = source[offset + 2] ?? 0;
      pixels[target + 1] = source[offset + 1] ?? 0;
      pixels[target + 2] = source[offset] ?? 0;
      offset += 3;
      target += 3;
    }
  }
}

/**
 * Converts 16 and 32-bit pixels, whose channels are located by masks.
 *
 * @param header Image description.
 * @param source Stored rows.
 * @param rowSize Size of a stored row in bytes.
 * @param channels Number of channels to write.
 * @param pixels Converted pixels.
 */
function copyMaskedPixels(header: BmpHeader, source: Buffer, rowSize: number, channels: number, pixels: Buffer): void {
  const bytesPerPixel = header.bitCount / 8;
  const readers = header.masks.slice(0, channels).map((mask) => {
    const shift = mask === 0 ? 0 : 31 - Math.clz32(mask & -mask);
    const maximum = mask >>> shift;
    return { mask, shift, scale: maximum === 0 ? 0 : 255 / maximum };
  });

  let target = 0;
  for (let row = 0; row < header.height; row += 1) {
    let offset = getStoredRow(header, row) * rowSize;
    for (let column = 0; column < header.width; column += 1) {
      let value = 0;
      if (offset + bytesPerPixel <= source.length) {
        value = bytesPerPixel === 2 ? source.readUInt16LE(offset) : source.readUInt32LE(offset);
      }
      for (const { mask, shift, scale } of readers) {
        pixels[target] = Math.round(((value & mask) >>> shift) * scale);
        target += 1;
      }
      offset += bytesPerPixel;
    }
  }
}
