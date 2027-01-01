/**
 * Tests the duplicate panel on the extension host side: scan, gallery changes and file deletion.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const sharp = require('sharp');
const { findDuplicateGroups } = require('../out/duplicateScan.js');
const { activateExtension, waitFor } = require('./fake_vscode.js');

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

/** @returns {string} Groups of the last state, such as "*a.png b.png | *c.png d.png", with the kept files marked. */
const describeGroups = () => (lastState()?.groups ?? []).map((group) => group.fileNames.map((name) => (
  `${inGallery(name) === group.keptPath ? '*' : ''}${name}`
)).join(' ')).join(' | ');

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

test('opening the panel finds the duplicates and keeps the likely originals', async () => {
  assert.equal(panel.posted[0].phase, 'running');
  await waitForGroups('a (1).png a (2).png *a.png | b.png *c.png');
  const size = contents.red.length * 2 + contents.blue.length;
  assert.equal(lastState().status, `2 groups, 3 copies, ${String(size)} B recoverable`);
  await waitFor(() => lastState().groups.every((group) => group.width === 8 && group.thumbnailSrc));
});

test('known files are not read again, and a cancelled scan can continue', async () => {
  const images = ['b.png', 'c.png'].map((name) => ({
    name, filePath: inGallery(name), size: contents.blue.length, mtimeMs: fs.statSync(inGallery(name)).mtimeMs
  }));
  const hashes = new Map();
  let hashedCount = 0;
  const scan = (isCancelled) => findDuplicateGroups(images, hashes, isCancelled, () => {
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
  await waitForGroups('a (1).png a (2).png *a.png | b.png *c.png');
});

test('the groups follow added, modified and removed files', async () => {
  writeImage('e.png', 'lime', 0);
  await waitForGroups('a (1).png a (2).png *a.png | b.png *c.png | *d.png e.png');
  writeImage('e.png', 'blue', 5);
  await waitForGroups('a (1).png a (2).png *a.png | b.png *c.png e.png');
  fs.unlinkSync(inGallery('e.png'));
  extension.reportFileChange(inGallery('e.png'));
  await waitForGroups('a (1).png a (2).png *a.png | b.png *c.png');
});

test('the chosen file is kept and excluded from the gallery selection', async () => {
  panel.receive({ type: 'keep-duplicate', filePath: inGallery('b.png') });
  panel.receive({ type: 'select-duplicate-group', keptPath: inGallery('b.png'), focusedPath: inGallery('c.png') });
  assert.deepEqual(gallery.posted.at(-1), {
    type: 'select-duplicate-group',
    filePaths: [inGallery('b.png'), inGallery('c.png')],
    keptPath: inGallery('b.png'),
    focusedPath: inGallery('c.png')
  });
  writeImage('f.png', 'lime', 50);
  await waitForGroups('a (1).png a (2).png *a.png | *b.png c.png | d.png *f.png');
});

test('copies are deleted only after a confirmation', async () => {
  extension.warningAnswer = undefined;
  panel.receive({ type: 'delete-duplicates', keptPath: inGallery('b.png') });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(fs.existsSync(inGallery('c.png')));
  assert.deepEqual(extension.warnings.at(-1), [
    'Move 1 copy to the trash?', `"b.png" is kept. Recoverable space: ${String(contents.blue.length)} B.`
  ]);

  extension.warningAnswer = 'Move to Trash';
  panel.receive({ type: 'delete-duplicates', keptPath: inGallery('b.png') });
  await waitForGroups('a (1).png a (2).png *a.png | d.png *f.png');
  await waitFor(() => !fs.existsSync(inGallery('c.png')));
  assert.deepEqual(extension.deletions, [{ name: 'c.png', useTrash: true }]);
});

test('files modified since the scan are never deleted', async () => {
  // Not reported to the gallery: the change is only found by the final check.
  fs.writeFileSync(inGallery('a (1).png'), contents.blue);
  fs.writeFileSync(inGallery('f.png'), contents.blue);
  panel.receive({ type: 'delete-duplicates' });
  await waitFor(() => !fs.existsSync(inGallery('a (2).png')));
  await waitFor(() => !describeGroups().includes('a (2).png'));
  assert.equal(extension.warnings.at(-2)[0], 'Move 3 copies to the trash?');
  assert.equal(extension.warnings.at(-1)[0], '2 copies not deleted: files changed since the scan.');
  assert.deepEqual(fs.readdirSync(galleryDirectory).sort(), ['a (1).png', 'a.png', 'b.png', 'd.png', 'f.png']);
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
