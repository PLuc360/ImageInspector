/**
 * Reading of the shooting information stored in EXIF data.
 */

/** Shooting information, formatted for display. */
export interface ExifSummary {
  dateTaken?: string;
  camera?: string;
  lens?: string;
  exposure?: string;
}

type ExifValue = string | number;

const TAG_MAKE = 0x010f;
const TAG_MODEL = 0x0110;
const TAG_EXIF_DIRECTORY = 0x8769;
const TAG_EXPOSURE_TIME = 0x829a;
const TAG_F_NUMBER = 0x829d;
const TAG_ISO = 0x8827;
const TAG_DATE_TAKEN = 0x9003;
const TAG_FOCAL_LENGTH = 0x920a;
const TAG_LENS_MODEL = 0xa434;

const TYPE_ASCII = 2;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const TYPE_RATIONAL = 5;

/**
 * Extracts the shooting information of an image.
 *
 * @param exif EXIF block, starting with the optional `Exif` header.
 * @returns Available information, empty when the block is missing or damaged.
 */
export function readExifSummary(exif: Buffer | undefined): ExifSummary {
  if (!exif) {
    return {};
  }

  try {
    const tiff = exif.toString('latin1', 0, 4) === 'Exif' ? exif.subarray(6) : exif;
    const isLittleEndian = tiff.toString('latin1', 0, 2) === 'II';
    const mainTags = readDirectory(tiff, readUint32(tiff, 4, isLittleEndian), isLittleEndian);
    const exifOffset = mainTags.get(TAG_EXIF_DIRECTORY);
    const tags = typeof exifOffset === 'number' ? readDirectory(tiff, exifOffset, isLittleEndian) : new Map<number, ExifValue>();

    return {
      dateTaken: formatDate(tags.get(TAG_DATE_TAKEN)),
      camera: formatCamera(mainTags.get(TAG_MAKE), mainTags.get(TAG_MODEL)),
      lens: getText(tags.get(TAG_LENS_MODEL)),
      exposure: formatExposure(tags)
    };
  } catch {
    // Damaged block: offsets point outside the buffer.
    return {};
  }
}

/**
 * Reads the text and number entries of one EXIF directory.
 *
 * @param tiff TIFF block.
 * @param offset Directory offset.
 * @param isLittleEndian Byte order.
 * @returns First value of each entry, by tag.
 */
function readDirectory(tiff: Buffer, offset: number, isLittleEndian: boolean): Map<number, ExifValue> {
  const tags = new Map<number, ExifValue>();
  const entryCount = readUint16(tiff, offset, isLittleEndian);
  for (let index = 0; index < entryCount; index += 1) {
    const entry = offset + 2 + index * 12;
    const tag = readUint16(tiff, entry, isLittleEndian);
    const type = readUint16(tiff, entry + 2, isLittleEndian);
    const count = readUint32(tiff, entry + 4, isLittleEndian);
    const value = entry + 8;

    if (type === TYPE_ASCII) {
      const start = count > 4 ? readUint32(tiff, value, isLittleEndian) : value;
      tags.set(tag, tiff.toString('utf8', start, start + count).split('\0')[0].trim());
    } else if (type === TYPE_SHORT) {
      tags.set(tag, readUint16(tiff, value, isLittleEndian));
    } else if (type === TYPE_LONG) {
      tags.set(tag, readUint32(tiff, value, isLittleEndian));
    } else if (type === TYPE_RATIONAL) {
      const start = readUint32(tiff, value, isLittleEndian);
      tags.set(tag, readUint32(tiff, start, isLittleEndian) / readUint32(tiff, start + 4, isLittleEndian));
    }
  }

  return tags;
}

/**
 * Reads a 16-bit unsigned integer.
 *
 * @param buffer Source buffer.
 * @param offset Value offset.
 * @param isLittleEndian Byte order.
 * @returns Value read.
 */
function readUint16(buffer: Buffer, offset: number, isLittleEndian: boolean): number {
  return isLittleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
}

/**
 * Reads a 32-bit unsigned integer.
 *
 * @param buffer Source buffer.
 * @param offset Value offset.
 * @param isLittleEndian Byte order.
 * @returns Value read.
 */
function readUint32(buffer: Buffer, offset: number, isLittleEndian: boolean): number {
  return isLittleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
}

/**
 * Returns a non-empty text value.
 *
 * @param value EXIF value.
 * @returns Text, or undefined.
 */
function getText(value: ExifValue | undefined): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Returns a strictly positive number, zero meaning unknown in EXIF data.
 *
 * @param value EXIF value.
 * @returns Number, or undefined.
 */
function getPositiveNumber(value: ExifValue | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Formats an EXIF date (`2026:12:31 10:20:30`).
 *
 * @param value EXIF value.
 * @returns Date with dashes, or undefined when it is not set.
 */
function formatDate(value: ExifValue | undefined): string | undefined {
  const match = /^(\d{4}):(\d{2}):(\d{2})(.*)$/.exec(getText(value) ?? '');
  return match && match[1] !== '0000' ? `${match[1]}-${match[2]}-${match[3]}${match[4]}` : undefined;
}

/**
 * Formats the camera name, without repeating the brand most models already include.
 *
 * @param make EXIF brand.
 * @param model EXIF model.
 * @returns Camera name, or undefined.
 */
function formatCamera(make: ExifValue | undefined, model: ExifValue | undefined): string | undefined {
  const brand = getText(make);
  const name = getText(model);
  if (!brand || !name) {
    return name ?? brand;
  }

  return name.toLowerCase().startsWith(brand.split(' ')[0].toLowerCase()) ? name : `${brand} ${name}`;
}

/**
 * Formats the exposure settings, for example `1/250 s, f/2.8, ISO 200, 50 mm`.
 *
 * @param tags EXIF values by tag.
 * @returns Available settings, or undefined.
 */
function formatExposure(tags: ReadonlyMap<number, ExifValue>): string | undefined {
  const round = (value: number): string => String(Math.round(value * 10) / 10);
  const time = getPositiveNumber(tags.get(TAG_EXPOSURE_TIME));
  const aperture = getPositiveNumber(tags.get(TAG_F_NUMBER));
  const iso = getPositiveNumber(tags.get(TAG_ISO));
  const focalLength = getPositiveNumber(tags.get(TAG_FOCAL_LENGTH));
  const settings = [
    time && (time < 0.3 ? `1/${String(Math.round(1 / time))} s` : `${round(time)} s`),
    aperture && `f/${round(aperture)}`,
    iso && `ISO ${String(iso)}`,
    focalLength && `${round(focalLength)} mm`
  ].filter(Boolean);

  return settings.length > 0 ? settings.join(', ') : undefined;
}
