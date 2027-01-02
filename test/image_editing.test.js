/**
 * Tests raster edits on generated images: quality, metadata, orientation and animations.
 */
const assert = require('node:assert/strict');
const { before, test } = require('node:test');
const sharp = require('sharp');
const { decodeBmp, encodeBmp } = require('../out/bmpFile.js');
const { editRasterImage, isLosslessWebp } = require('../out/imageEditing.js');

const LEFT = { kind: 'rotate', direction: 'left' };
const RIGHT = { kind: 'rotate', direction: 'right' };
const HORIZONTAL = { kind: 'mirror', axis: 'horizontal' };
const VERTICAL = { kind: 'mirror', axis: 'vertical' };
const CROP = { kind: 'crop', bounds: { left: 2, top: 1, width: 30, height: 20 } };

let noise;
let photo;

/** @param {Buffer} image Encoded image. @param {object} operation Edit. @returns {Promise<Buffer>} Edited image. */
const edit = (image, operation) => editRasterImage(sharp, image, operation);

/** @param {Buffer} image Encoded image. @param {object} [options] Input options. @returns {Promise<Buffer>} Displayed pixels. */
const pixels = (image, options) => sharp(image, options).autoOrient().ensureAlpha().raw().toBuffer();

/** @param {Buffer} left Raw pixels. @param {Buffer} right Raw pixels. @returns {number} PSNR in dB. */
function psnr(left, right) {
  assert.equal(left.length, right.length);
  const squaredError = left.reduce((sum, value, index) => sum + (value - right[index]) ** 2, 0);
  return squaredError === 0 ? Infinity : 10 * Math.log10(65025 / (squaredError / left.length));
}

before(async () => {
  noise = await sharp({
    create: { width: 300, height: 200, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 40 } }
  }).blur(1.2).png().toBuffer();
  photo = await sharp(noise)
    .withMetadata({ orientation: 6, density: 300, icc: 'p3', exif: { IFD0: { Copyright: 'owner' } } })
    .jpeg({ quality: 95 })
    .toBuffer();
});

test('JPEG edits keep metadata and apply the EXIF orientation', async () => {
  const metadata = await sharp(await edit(photo, RIGHT)).metadata();
  assert.ok(metadata.exif.includes('owner'));
  assert.ok(metadata.icc);
  assert.equal(metadata.density, 300);
  assert.equal(metadata.orientation ?? 1, 1);
  assert.deepEqual([metadata.width, metadata.height], [300, 200]);
});

test('JPEG quality survives four rotations', async () => {
  let rotated = photo;
  for (let turn = 0; turn < 4; turn += 1) {
    rotated = await edit(rotated, RIGHT);
  }
  assert.ok(psnr(await pixels(photo), await pixels(rotated)) > 42);
});

test('crop bounds use displayed coordinates', async () => {
  const bounds = { left: 10, top: 210, width: 60, height: 50 };
  const displayed = await sharp(photo).autoOrient().png().toBuffer();
  const expected = await sharp(displayed).extract(bounds).ensureAlpha().raw().toBuffer();
  assert.ok(psnr(expected, await pixels(await edit(photo, { kind: 'crop', bounds }))) > 38);
});

for (const [name, format, options] of [
  ['PNG', 'png', {}], ['palette PNG', 'png', { palette: true }], ['WebP', 'webp', { lossless: true }], ['TIFF', 'tiff', { compression: 'none' }]
]) {
  test(`lossless ${name} edits are reversible`, async () => {
    const source = await sharp(noise)[format](options).toBuffer();
    for (const [first, second] of [[LEFT, RIGHT], [HORIZONTAL, HORIZONTAL], [VERTICAL, VERTICAL]]) {
      const restored = await edit(await edit(source, first), second);
      assert.equal((await sharp(restored).metadata()).format, format);
      assert.ok((await pixels(source)).equals(await pixels(restored)));
    }
  });
}

/**
 * Builds a BMP file with the most common header.
 *
 * @param {{ width: number, height: number, bits: number, compression?: number, extra?: number[], rows: number[] }} image
 *   Dimensions, encoding, masks or palette as 32-bit values, and stored bytes.
 * @returns {Buffer} File content.
 */
function createBmp({ width, height, bits, compression = 0, extra = [], rows }) {
  const header = Buffer.alloc(54 + extra.length * 4);
  header.write('BM');
  header.writeUInt32LE(header.length, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(bits, 28);
  header.writeUInt32LE(compression, 30);
  extra.forEach((value, index) => header.writeUInt32LE(value, 54 + index * 4));
  return Buffer.concat([header, Buffer.from(rows)]);
}

test('BMP encodings are decoded', () => {
  const red = [255, 0, 0];
  const blue = [0, 0, 255];
  const palette = [0xFF0000, 0x0000FF];
  const expected = [...red, ...blue, ...blue, ...blue, ...red, ...red];
  const readPixels = (image) => Array.from(decodeBmp(createBmp({ width: 3, height: 2, ...image })).pixels);

  // Rows are padded to 4 bytes, and stored from bottom to top unless the height is negative.
  const top = [0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0, 0];
  const bottom = [255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0];
  assert.deepEqual(readPixels({ bits: 24, rows: [...bottom, ...top] }), expected);
  assert.deepEqual(readPixels({ bits: 24, height: -2, rows: [...top, ...bottom] }), expected);
  // Bottom row: blue, red, red. Top row: red, blue, blue.
  assert.deepEqual(readPixels({ bits: 1, extra: palette, rows: [0x80, 0, 0, 0, 0x60, 0, 0, 0] }), expected);
  assert.deepEqual(readPixels({
    bits: 8, compression: 1, extra: [...palette, ...Array(254).fill(0)], rows: [1, 1, 2, 0, 0, 0, 0, 3, 0, 1, 1, 0, 0, 1]
  }), expected);
  assert.deepEqual(readPixels({ bits: 16, compression: 3, extra: [0xF800, 0x7E0, 0x1F], rows: [0x1F, 0, 0, 0xF8, 0, 0xF8, 0, 0, 0, 0xF8, 0x1F, 0, 0x1F, 0, 0, 0] }), expected);
  assert.throws(() => readPixels({ bits: 24, compression: 4, rows: [] }), /not supported/);
  assert.throws(() => readPixels({ width: 1e9, bits: 24, rows: [] }), /dimensions/);
});

test('BMP edits are lossless and keep the format', async () => {
  for (const channels of [3, 4]) {
    const { data, info } = await sharp(noise).resize(31, 20).ensureAlpha(0.5).raw().toBuffer({ resolveWithObject: true });
    const source = { width: info.width, height: info.height, pixelsPerMeter: 3780, channels };
    source.pixels = channels === 4 ? data : await sharp(data, { raw: info }).removeAlpha().raw().toBuffer();
    const file = encodeBmp(source);
    assert.deepEqual(decodeBmp(file), source);

    const rotated = decodeBmp(await edit(file, LEFT));
    assert.deepEqual([rotated.width, rotated.height, rotated.channels, rotated.pixelsPerMeter], [20, 31, channels, 3780]);
    for (const [first, second] of [[LEFT, RIGHT], [HORIZONTAL, HORIZONTAL], [VERTICAL, VERTICAL]]) {
      assert.ok((await edit(await edit(file, first), second)).equals(file));
    }
    const cropped = decodeBmp(await edit(file, { kind: 'crop', bounds: { left: 30, top: 19, width: 1, height: 1 } }));
    assert.ok(cropped.pixels.equals(source.pixels.subarray(-channels)));
  }
});

test('16-bit PNG depth is preserved', async () => {
  const source = await sharp(noise).toColourspace('rgb16').png().toBuffer();
  assert.equal((await sharp(await edit(source, HORIZONTAL)).metadata()).depth, 'ushort');
});

test('lossless WebP is detected', async () => {
  assert.equal(isLosslessWebp(await sharp(noise).webp({ lossless: true }).toBuffer()), true);
  assert.equal(isLosslessWebp(await sharp(noise).webp().toBuffer()), false);
});

for (const [name, format, options] of [
  ['GIF', 'gif', { delay: [100, 200, 300], loop: 2 }],
  ['animated WebP', 'webp', { delay: [100, 200, 300], loop: 2, lossless: true }],
  ['multi-page TIFF', 'tiff', { compression: 'lzw' }]
]) {
  test(`${name} edits apply to every frame in order`, async () => {
    const frames = await Promise.all(['red', 'lime', 'blue'].map((background, index) => sharp({
      create: { width: 60, height: 40, channels: 4, background }
    }).composite([{
      input: { create: { width: 9, height: 5, channels: 4, background: 'white' } }, left: 3 + index * 10, top: 2
    }]).png().toBuffer()));
    const source = await sharp(frames, { join: { animated: true } })[format](options).toBuffer();
    const sourceMetadata = await sharp(source).metadata();

    for (const [operation, apply] of [
      [LEFT, (frame) => frame.rotate(-90)], [RIGHT, (frame) => frame.rotate(90)],
      [HORIZONTAL, (frame) => frame.flop()], [VERTICAL, (frame) => frame.flip()],
      [CROP, (frame) => frame.extract(CROP.bounds)]
    ]) {
      const edited = await edit(source, operation);
      const metadata = await sharp(edited).metadata();
      for (const key of ['format', 'pages', 'delay', 'loop']) {
        assert.deepEqual(metadata[key], sourceMetadata[key]);
      }
      for (let page = 0; page < 3; page += 1) {
        const frame = await sharp(source, { page }).png().toBuffer();
        const expected = await apply(sharp(frame)).ensureAlpha().raw().toBuffer();
        assert.ok(expected.equals(await pixels(edited, { page })), `${JSON.stringify(operation)} frame ${page}`);
      }
    }
  });
}
