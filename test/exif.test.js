/**
 * Tests the reading of EXIF shooting information.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const sharp = require('sharp');
const { readExifSummary } = require('../out/exif.js');

/**
 * Creates the EXIF block of a small image.
 *
 * @param {string} format Output format.
 * @param {object} exif EXIF values by directory.
 * @returns {Promise<Buffer>} EXIF block read back from the image.
 */
async function createExif(format, exif) {
  const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } })
    .withExif(exif).toFormat(format).toBuffer();
  return (await sharp(image).metadata()).exif;
}

test('the shooting information is formatted', async () => {
  for (const format of ['jpeg', 'webp', 'png']) {
    const exif = await createExif(format, {
      IFD0: { Make: 'NIKON CORPORATION', Model: 'NIKON Z 6' },
      IFD2: {
        DateTimeOriginal: '2026:12:31 10:20:30', LensModel: 'Z 50mm f/1.8', ExposureTime: '1/250', FNumber: '28/10',
        ISOSpeedRatings: '200', FocalLength: '50/1'
      }
    });
    assert.deepEqual(readExifSummary(exif), {
      dateTaken: '2026-12-31 10:20:30', camera: 'NIKON Z 6', lens: 'Z 50mm f/1.8', exposure: '1/250 s, f/2.8, ISO 200, 50 mm'
    });
  }
});

test('missing, partial and damaged information is ignored', async () => {
  assert.deepEqual(readExifSummary(undefined), {});
  const exif = await createExif('jpeg', { IFD0: { Make: 'Canon', Model: 'EOS R5' }, IFD2: { ExposureTime: '2/1' } });
  assert.equal(readExifSummary(exif).camera, 'Canon EOS R5');
  assert.equal(readExifSummary(exif).exposure, '2 s');
  assert.equal(readExifSummary(exif).lens, undefined);
  for (let length = 0; length < exif.length; length += 1) {
    assert.doesNotThrow(() => readExifSummary(exif.subarray(0, length)));
  }
});

test('big-endian information is read', () => {
  // Header, then one directory with one entry: Model = "X1".
  const exif = Buffer.from('4d4d002a00000008000101100002000000035831000000000000', 'hex');
  assert.equal(readExifSummary(exif).camera, 'X1');
});
