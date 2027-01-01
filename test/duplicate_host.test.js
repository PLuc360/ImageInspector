/**
 * Tests the duplicate panel on the extension host side: scan, gallery changes and file deletion.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const sharp = require('sharp');
const { findIdenticalGroups } = require('../out/duplicateScan.js');
const { activateExtension, waitFor } = require('./fake_vscode.js');
const { areSimilarImages, computeImageSignature } = require('../out/similarImages.js');

const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'image-inspector-duplicates-'));
const galleryDirectory = path.join(workDirectory, 'gallery');
const contents = {};
let extension;
let gallery;
let panel;

/** @param {string} name File name. @returns {string} Path inside the test gallery. */
const inGallery = (name) => path.join(galleryDirectory, name);

/** @returns {object} Last state sent to the duplicate panel. */
const lastState = () => panel.posted.findLast((message) => message.type === 'duplicate-panel-state');

/** @returns {string} Groups of the last state, such as "a.png b.png | c.png d.png". */
const describeGroups = () => (lastState()?.groups ?? []).map((group) => group.files.map((file) => file.name).join(' ')).join(' | ');

/** @param {string} expected Groups to wait for. */
async function waitForGroups(expected) {
  await waitFor(() => lastState()?.phase === 'complete' && describeGroups() === expected)
    .catch(() => assert.equal(describeGroups(), expected));
}

/**
 * Writes an image, reported to the gallery once it is open.
 *
 * @param {string} name File name.
 * @param {string} color Content: images of the same color are identical.
 * @param {number} ageSeconds Age of the modification date.
 */
function writeImage(name, color, ageSeconds) {
  fs.writeFileSync(inGallery(name), contents[color]);
  const date = new Date(Date.UTC(2026, 0, 1) - ageSeconds * 1000);
  fs.utimesSync(inGallery(name), date, date);
  extension?.reportFileChange(inGallery(name));
}

before(async () => {
  fs.mkdirSync(galleryDirectory);
  for (const color of ['red', 'blue', 'lime']) {
    contents[color] = await sharp({ create: { width: 8, height: 6, channels: 3, background: color } }).png().toBuffer();
  }
  writeImage('a (1).png', 'red', 0);
  writeImage('a (2).png', 'red', 0);
  writeImage('a.png', 'red', 0);
  writeImage('b.png', 'blue', 0);
  writeImage('c.png', 'blue', 100);
  writeImage('d.png', 'lime', 0);
  extension = activateExtension(path.join(workDirectory, 'storage'));
  gallery = await extension.openGallery(galleryDirectory);
  await gallery.receive({ type: 'open-duplicate-panel' });
  panel = extension.galleryPanel;
  panel.receive({ type: 'duplicate-panel-ready' });
});

after(async () => {
  // Let the debounced cache write finish before removing its folder.
  await new Promise((resolve) => setTimeout(resolve, 400));
  fs.rmSync(workDirectory, { recursive: true, force: true });
});

test('opening the panel finds the duplicates', async () => {
  assert.equal(panel.posted[0].phase, 'running');
  await waitForGroups('a (1).png a (2).png a.png | b.png c.png');
  assert.equal(lastState().status, '2 groups, 5 files');
  await waitFor(() => lastState().groups.every(({ files }) => files[0].width === 8 && files[0].thumbnailSrc));
});

test('known files are not read again, and a cancelled scan can continue', async () => {
  const images = ['b.png', 'c.png'].map((name) => ({
    name, filePath: inGallery(name), size: contents.blue.length, mtimeMs: fs.statSync(inGallery(name)).mtimeMs
  }));
  const hashes = new Map();
  let hashedCount = 0;
  const scan = (isCancelled) => findIdenticalGroups(images, hashes, isCancelled, () => {
    hashedCount += 1;
  });
  assert.deepEqual(await scan(() => true), []);
  assert.equal((await scan(() => false)).length, 1);
  assert.equal((await scan(() => false)).length, 1);
  assert.equal(hashedCount, 2);

  const start = panel.posted.length;
  panel.receive({ type: 'start-duplicate-search' });
  panel.receive({ type: 'cancel-duplicate-search' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(panel.posted.slice(start).map(({ phase }) => phase), ['running', 'cancelled']);
  panel.receive({ type: 'start-duplicate-search' });
  await waitForGroups('a (1).png a (2).png a.png | b.png c.png');
});

test('the groups follow added, modified and removed files', async () => {
  writeImage('e.png', 'lime', 0);
  await waitForGroups('a (1).png a (2).png a.png | b.png c.png | d.png e.png');
  writeImage('e.png', 'blue', 5);
  await waitForGroups('a (1).png a (2).png a.png | b.png c.png e.png');
  fs.unlinkSync(inGallery('e.png'));
  extension.reportFileChange(inGallery('e.png'));
  await waitForGroups('a (1).png a (2).png a.png | b.png c.png');
});

test('the selection of a group is applied in the gallery', async () => {
  panel.receive({
    type: 'select-duplicate-files', filePaths: [inGallery('b.png'), inGallery('d.png')], focusedPath: inGallery('c.png')
  });
  // Only the files of the groups can be selected.
  assert.deepEqual(gallery.posted.at(-1), {
    type: 'select-duplicate-files', filePaths: [inGallery('b.png')], focusedPath: inGallery('c.png')
  });
  writeImage('f.png', 'lime', 50);
  await waitForGroups('a (1).png a (2).png a.png | b.png c.png | d.png f.png');
});

/** @param {...string} names Files to delete from the panel. */
const requestDeletion = (...names) => panel.receive({ type: 'delete-duplicates', filePaths: names.map(inGallery) });

test('the selected files are deleted only after a confirmation', async () => {
  extension.warningAnswer = undefined;
  requestDeletion('c.png');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(fs.existsSync(inGallery('c.png')));
  assert.deepEqual(extension.warnings.at(-1), [
    'Move 1 file to the trash?', `At least one file remains in each group. Recoverable space: ${String(contents.blue.length)} B.`
  ]);

  extension.warningAnswer = 'Move to Trash';
  requestDeletion('c.png');
  await waitForGroups('a (1).png a (2).png a.png | d.png f.png');
  await waitFor(() => !fs.existsSync(inGallery('c.png')));
  assert.deepEqual(extension.deletions, [{ name: 'c.png', useTrash: true }]);
});

test('a file is never deleted when it or the remaining ones changed since the scan', async () => {
  // Not reported to the gallery: the change is only found by the final check.
  fs.writeFileSync(inGallery('a (1).png'), contents.blue);
  fs.writeFileSync(inGallery('f.png'), contents.blue);
  requestDeletion('a (1).png', 'a (2).png', 'd.png');
  await waitFor(() => !fs.existsSync(inGallery('a (2).png')));
  await waitFor(() => !describeGroups().includes('a (2).png'));
  assert.equal(extension.warnings.at(-2)[0], 'Move 3 files to the trash?');
  assert.equal(extension.warnings.at(-1)[0], '2 files not deleted: files changed since the scan.');
  assert.deepEqual(fs.readdirSync(galleryDirectory).sort(), ['a (1).png', 'a.png', 'b.png', 'd.png', 'f.png']);
});

test('a whole group can be deleted after a specific warning', async () => {
  writeImage('g (1).png', 'lime', 0);
  writeImage('g (2).png', 'lime', 0);
  await waitFor(() => lastState().phase === 'complete' && describeGroups().includes('g (1).png g (2).png'));
  const { files } = lastState().groups.find((group) => group.files.some((file) => file.name === 'g (1).png'));
  requestDeletion(...files.map((file) => file.name));
  await waitFor(() => !fs.existsSync(inGallery('g (1).png')) && !fs.existsSync(inGallery('g (2).png')));
  // f.png changed since the scan, so a second message says that it stays.
  assert.ok(fs.existsSync(inGallery('f.png')));
  assert.match(extension.warnings.at(-2)[1], /^Warning: all the files of 1 group are selected/);
  writeImage('d.png', 'lime', 0);
});

test('reopening the panel finds the changes made while it was closed', async () => {
  panel.dispose();
  for (const name of ['a (1).png', 'f.png']) {
    fs.unlinkSync(inGallery(name));
    extension.reportFileChange(inGallery(name));
  }
  await waitFor(() => gallery.posted.some((message) => message.removedPaths?.includes(inGallery('f.png'))));
  await gallery.receive({ type: 'open-duplicate-panel' });
  panel = extension.galleryPanel;
  panel.receive({ type: 'duplicate-panel-ready' });
  await waitForGroups('');
  assert.equal(lastState().status, 'No duplicates found');
});

test('similar images are found among resized and converted copies only', async () => {
  // Two scenes with the same background: only the object differs.
  const draw = (shape) => Buffer.from(`<svg width="600" height="400"><defs><linearGradient id="g" x2="1" y2="1">
    <stop stop-color="#124"/><stop offset="1" stop-color="#fc8"/></linearGradient></defs>
    <rect width="600" height="400" fill="url(#g)"/>${shape}</svg>`);
  const scene = draw('<circle cx="180" cy="200" r="60" fill="#d33"/>');
  await sharp(scene).png().toFile(inGallery('scene.png'));
  await sharp(scene).resize(200).jpeg({ quality: 50 }).toFile(inGallery('scene small.jpg'));
  await sharp(scene).avif({ quality: 40 }).toFile(inGallery('scene.avif'));
  await sharp(scene).resize(400, 400, { fit: 'cover' }).png().toFile(inGallery('scene cropped.png'));
  await sharp(draw('<circle cx="180" cy="200" r="60" fill="#3d3"/>')).png().toFile(inGallery('other object.png'));
  const names = ['scene.png', 'scene small.jpg', 'scene.avif', 'scene cropped.png', 'other object.png'];
  names.forEach((name) => extension.reportFileChange(inGallery(name)));

  panel.receive({ type: 'set-duplicate-mode', mode: 'similar' });
  await waitForGroups('scene small.jpg scene.avif scene.png');
  const { mode, groups: [{ files }] } = lastState();
  assert.equal(mode, 'similar');
  assert.ok(files.every((file) => file.thumbnailSrc));
  assert.deepEqual(files.map((file) => file.width), [200, 600, 600]);
});

test('images are compared without their plain borders', async () => {
  const addBorder = (image, size, background) => sharp(image)
    .extend({ top: size, bottom: size * 3, left: size, right: size, background }).png().toBuffer();
  const small = await sharp(inGallery('scene.png')).resize(450).png().toBuffer();
  const other = await sharp(inGallery('other object.png')).resize(450).png().toBuffer();
  const framed = await addBorder(small, 20, '#fff');
  const signatures = await Promise.all([
    fs.readFileSync(inGallery('scene.png')), framed, await addBorder(await addBorder(small, 4, '#000'), 25, '#28a'), await addBorder(other, 20, '#fff')
  ].map(async (image) => {
    const thumbnail = await sharp(image).resize(320, 320, { fit: 'inside' }).webp({ quality: 72 }).toBuffer();
    return computeImageSignature(`data:image/webp;base64,${thumbnail.toString('base64')}`);
  }));
  const [scene, ...others] = signatures;
  assert.deepEqual(others.map((signature) => areSimilarImages(scene, signature)), [true, true, false]);
  // Two framed images are not similar because of their frames.
  assert.equal(areSimilarImages(signatures[1], signatures[3]), false);

  fs.writeFileSync(inGallery('scene framed.png'), framed);
  extension.reportFileChange(inGallery('scene framed.png'));
  await waitForGroups('scene framed.png scene small.jpg scene.avif scene.png');
  fs.unlinkSync(inGallery('scene framed.png'));
  extension.reportFileChange(inGallery('scene framed.png'));
  await waitForGroups('scene small.jpg scene.avif scene.png');
});

test('two images open side by side, without changing the gallery selection', async () => {
  const [first, second] = ['scene.png', 'scene small.jpg'].map(inGallery);
  const compare = async (...filePaths) => {
    const count = extension.openedPanels.length;
    panel.receive({ type: 'compare-duplicates', filePaths });
    await waitFor(() => extension.openedPanels.length > count && extension.openedPanels.at(-1).posted.at(-1)?.type === 'set-compare-image');
    return extension.openedPanels.at(-1);
  };
  gallery.viewColumn = 3;
  const galleryMessageCount = gallery.posted.length;
  const details = await compare(first, second);
  assert.equal(details.viewColumn, 3);
  assert.ok(details.webview.html.includes('alt="scene.png"'));
  const { label, mode } = details.posted.at(-1);
  assert.deepEqual([label, mode], ['scene small.jpg', 'side-by-side']);
  assert.equal(gallery.posted.length, galleryMessageCount);

  // The tab of the first image now displays another one.
  await extension.provider.syncGalleryNavigationOrderForFolder(galleryDirectory, [{ filePath: first }, { filePath: inGallery('a.png') }], [0, 1]);
  details.receive({ type: 'navigate-gallery-image', direction: 'next' });
  await waitFor(() => details.webview.html.includes('alt="a.png"'));
  details.posted.length = 0;
  assert.equal(await compare(first, inGallery('scene.avif')), details);
  assert.ok(details.webview.html.includes('alt="scene.png"'));
  assert.equal(details.posted.at(-1).label, 'scene.avif');

  const openedCount = extension.openedPanels.length;
  panel.receive({ type: 'compare-duplicates', filePaths: [first, inGallery('a.png')] });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(extension.openedPanels.length, openedCount);
});

test('similar images can be deleted at once, with a reminder that they differ', async () => {
  requestDeletion('scene.png', 'scene.avif');
  await waitForGroups('');
  await waitFor(() => !fs.existsSync(inGallery('scene.png')) && !fs.existsSync(inGallery('scene.avif')));
  assert.match(extension.warnings.at(-1)[1], /remains in each group. These images look the same/);
  assert.ok(fs.existsSync(inGallery('scene small.jpg')));
  assert.equal(lastState().status, 'No similar images found');
});
