/**
 * Tests the gallery on the extension host side: metadata loading and file deletion.
 */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const sharp = require('sharp');
const { appendToCacheFile, readCacheFile } = require('../out/galleryCacheFile.js');
const { ROOT, activateExtension, waitFor } = require('./fake_vscode.js');

const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'image-inspector-test-'));
const galleryDirectory = path.join(workDirectory, 'gallery');
let cacheFile;
let extension;
let panel;

/** @param {string} name File name. @returns {string} Path inside the test gallery. */
const inGallery = (name) => path.join(galleryDirectory, name);

/** @returns {Promise<object[]>} Images currently known by the host. */
async function listImages() {
  await panel.receive({ type: 'request-gallery-data' });
  return panel.posted.at(-1).images;
}

/** @returns {Promise<string>} Comma-separated image names. */
const listNames = async () => (await listImages()).map((image) => image.name).join();

before(async () => {
  fs.mkdirSync(galleryDirectory);
  for (const name of ['a.png', 'b.png', 'c.png', 'd.png']) {
    fs.copyFileSync(path.join(ROOT, 'assets', 'icon.png'), inGallery(name));
  }
  fs.writeFileSync(inGallery('unreadable.png'), 'not an image');
  const cacheDirectory = path.join(workDirectory, 'storage', 'gallery-cache');
  cacheFile = path.join(cacheDirectory, `${createHash('sha1').update(galleryDirectory).digest('hex')}.jsonl`);
  const staleEntry = {
    versionKey: '', name: 'gone.png', type: 'PNG', size: 1, width: 1, height: 1, mtimeMs: 1, thumbUrl: '', sortMtimeMs: 1
  };
  fs.mkdirSync(cacheDirectory, { recursive: true });
  // Cache format used before 1.21.
  fs.writeFileSync(cacheFile.replace('.jsonl', '.json'), JSON.stringify({ version: 1, items: { [inGallery('gone.png')]: staleEntry } }));
  extension = activateExtension(path.join(workDirectory, 'storage'));
  panel = await extension.openGallery(galleryDirectory);
  await waitFor(async () => (await listImages()).every((image) => image.type !== 'Loading...'));
});

after(async () => {
  // Let the debounced cache write finish before removing its folder.
  await new Promise((resolve) => setTimeout(resolve, 400));
  fs.rmSync(workDirectory, { recursive: true, force: true });
});

test('unreadable images do not stay in the loading state', async () => {
  const images = await listImages();
  assert.equal(images.find((image) => image.name === 'unreadable.png').type, 'Unknown');
  assert.equal(images.find((image) => image.name === 'a.png').type, 'PNG');
});

test('an up-to-date gallery is not sent again', async () => {
  await panel.receive({ type: 'request-gallery-data' });
  const { revision } = panel.posted.at(-1);
  const count = panel.posted.length;
  await panel.receive({ type: 'request-gallery-data', revision });
  assert.equal(panel.posted.length, count);
  await panel.receive({ type: 'request-gallery-data', revision: revision - 1 });
  assert.equal(panel.posted.at(-1).type, 'gallery-data');
});

test('the previous disk cache is converted, without missing files', async () => {
  let names = [];
  await waitFor(async () => {
    names = Array.from((await readCacheFile(cacheFile)).keys(), (file) => path.basename(file));
    return names.includes('d.png');
  });
  assert.deepEqual(names.sort(), ['a.png', 'b.png', 'c.png', 'd.png']);
  assert.ok(!fs.existsSync(cacheFile.replace('.jsonl', '.json')));
});

test('the disk cache survives truncated writes and stays compact', async () => {
  const file = path.join(workDirectory, 'cache.jsonl');
  assert.equal(await readCacheFile(file), undefined);
  await appendToCacheFile(file, new Map([['a', 1], ['b', 2]]));
  fs.appendFileSync(file, '\n["c",');
  await appendToCacheFile(file, new Map([['a', null], ['d', 4]]));
  assert.deepEqual(Array.from(await readCacheFile(file)), [['b', 2], ['d', 4]]);

  for (let value = 0; value < 3; value += 1) {
    await appendToCacheFile(file, new Map(Array.from({ length: 600 }, (_, key) => [`k${key}`, value])));
  }
  const { size } = fs.statSync(file);
  const values = await readCacheFile(file);
  assert.ok(fs.statSync(file).size < size / 2);
  assert.deepEqual(await readCacheFile(file), values);
});

test('duplicate search groups identical files and reports its progress', async () => {
  const start = panel.posted.length;
  void panel.receive({ type: 'start-duplicate-search' });
  await waitFor(() => panel.posted.some((message) => message.type === 'duplicate-scan-complete'));
  const messages = panel.posted.slice(start);
  assert.deepEqual(messages.map((message) => message.type), [
    'duplicate-scan-started', 'duplicate-scan-progress', 'duplicate-scan-progress', 'duplicate-group-found', 'duplicate-scan-complete'
  ]);
  assert.deepEqual(messages[3].group.fileNames, ['a.png', 'b.png', 'c.png', 'd.png']);
  assert.match(messages[3].group.thumbnailSrc, /^data:image\/webp/);
  assert.deepEqual([messages[4].total, messages[4].status], [4, '1 groups found (4 files).']);
});

test('files added, modified and removed in the folder update the gallery', async () => {
  const getImage = async (name) => (await listImages()).find((image) => image.name === name);
  const original = await getImage('a.png');

  await sharp({ create: { width: 7, height: 5, channels: 3, background: 'red' } }).png().toFile(inGallery('b2.png'));
  extension.reportFileChange(inGallery('b2.png'));
  await waitFor(async () => (await getImage('b2.png'))?.width === 7);
  assert.equal(await listNames(), 'a.png,b.png,b2.png,c.png,d.png,unreadable.png');
  const [update] = panel.posted.filter((message) => message.type === 'update-image-list');
  assert.deepEqual([update.removedPaths, update.added.map(({ index, image }) => [index, image.name])], [[], [[2, 'b2.png']]]);

  await sharp({ create: { width: 9, height: 5, channels: 3, background: 'red' } }).png().toFile(inGallery('b2.png'));
  extension.reportFileChange(inGallery('b2.png'));
  await waitFor(async () => (await getImage('b2.png')).width === 9);

  fs.unlinkSync(inGallery('b2.png'));
  extension.reportFileChange(inGallery('b2.png'));
  await waitFor(async () => (await listNames()) === 'a.png,b.png,c.png,d.png,unreadable.png');
  assert.deepEqual(await getImage('a.png'), original);
});

test('changes that do not concern images are ignored', async () => {
  const count = panel.posted.length;
  extension.reportFileChange(inGallery('notes.txt'));
  extension.reportFileChange(inGallery('a.png'));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(panel.posted.length, count);
});

test('overlapping deletions use the trash and target the right files', async () => {
  void panel.receive({ type: 'remove-image', filePaths: [inGallery('a.png')] });
  void panel.receive({ type: 'remove-image', filePaths: [inGallery('b.png'), path.join(workDirectory, 'other.png')] });
  extension.reportFileChange(inGallery('a.png'));
  assert.equal(await listNames(), 'c.png,d.png,unreadable.png');
  await waitFor(() => extension.deletions.length === 2);
  assert.deepEqual(extension.deletions, [{ name: 'a.png', useTrash: true }, { name: 'b.png', useTrash: true }]);
  assert.ok(fs.existsSync(inGallery('c.png')));
});

test('a file being deleted does not come back in the gallery', async () => {
  // The trash is slow here, so the folder is read while the file still exists.
  fs.copyFileSync(inGallery('d.png'), inGallery('e.png'));
  extension.reportFileChange(inGallery('e.png'));
  await waitFor(async () => (await listNames()).includes(',e.png'));
  let finishDeletion;
  extension.beforeDelete = () => new Promise((resolve) => {
    finishDeletion = resolve;
  });
  void panel.receive({ type: 'remove-image', filePaths: [inGallery('e.png')] });
  extension.reportFileChange(inGallery('e.png'));
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(await listNames(), 'c.png,d.png,unreadable.png');
  extension.beforeDelete = undefined;
  finishDeletion();
  await waitFor(() => !fs.existsSync(inGallery('e.png')));
});

test('an image deleted from Image Details leaves the gallery', async () => {
  fs.copyFileSync(inGallery('d.png'), inGallery('f.png'));
  extension.reportFileChange(inGallery('f.png'));
  await waitFor(async () => (await listNames()).includes(',f.png'));
  const details = await extension.openImage(inGallery('f.png'));
  details.receive({ type: 'delete-image', filePath: inGallery('f.png') });
  await waitFor(() => details.disposed);
  assert.ok(!fs.existsSync(inGallery('f.png')));
  assert.deepEqual(panel.posted.at(-1).removedPaths, [inGallery('f.png')]);
  assert.equal(await listNames(), 'c.png,d.png,unreadable.png');
});

test('changing the image in Image Details selects it in the gallery', async () => {
  const selections = () => panel.posted.filter((message) => message.type === 'select-image').map((message) => path.basename(message.filePath));
  const count = selections().length;
  const names = ['c.png', 'd.png'].map(inGallery);
  await extension.provider.openImageFromGallery(names.map((filePath) => ({ filePath })), 0, []);
  extension.openedPanels.at(-1).receive({ type: 'navigate-gallery-image', direction: 'next' });
  await waitFor(() => selections().length === count + 2);
  assert.deepEqual(selections().slice(count), ['c.png', 'd.png']);
});

test('the context menu only acts on gallery images', async () => {
  await panel.receive({ type: 'copy-image-paths', filePaths: [inGallery('c.png'), path.join(workDirectory, 'x.png'), inGallery('d.png')] });
  assert.equal(extension.clipboard, `${inGallery('c.png')}\n${inGallery('d.png')}`);
  await panel.receive({ type: 'request-image-source', filePaths: [inGallery('c.png')] });
  assert.match(panel.posted.at(-1).source, /c\.png\?v=/);
});

test('a permanent deletion requires a confirmation', async (context) => {
  context.mock.method(console, 'error', () => {});
  extension.trashAvailable = false;

  void panel.receive({ type: 'remove-image', filePaths: [inGallery('c.png')] });
  await waitFor(() => panel.posted.at(-1).resetSelection);
  assert.ok(fs.existsSync(inGallery('c.png')));
  assert.equal(await listNames(), 'c.png,d.png,unreadable.png');

  extension.warningAnswer = 'Delete Permanently';
  void panel.receive({ type: 'remove-image', filePaths: [inGallery('c.png')] });
  await waitFor(() => !fs.existsSync(inGallery('c.png')));
  assert.equal(await listNames(), 'd.png,unreadable.png');
});
