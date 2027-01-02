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

test('the dimensions cached by previous versions are corrected for upright photos', async () => {
  const folder = path.join(workDirectory, 'photos');
  const filePath = path.join(folder, 'photo.jpg');
  fs.mkdirSync(folder);
  await sharp({ create: { width: 30, height: 20, channels: 3, background: 'red' } }).withMetadata({ orientation: 6 }).jpeg().toFile(filePath);
  const { size, mtimeMs } = fs.statSync(filePath);
  const thumbnail = await sharp(filePath).autoOrient().webp().toBuffer();
  await appendToCacheFile(path.join(path.dirname(cacheFile), `${createHash('sha1').update(folder).digest('hex')}.jsonl`), new Map([[filePath, {
    versionKey: `${filePath}::${size}::${mtimeMs}`, name: 'photo.jpg', type: 'JPEG', size, width: 30, height: 20,
    mtimeMs, thumbUrl: `data:image/webp;base64,${thumbnail.toString('base64')}`, sortMtimeMs: mtimeMs
  }]]));

  const photoPanel = await extension.openGallery(folder);
  await photoPanel.receive({ type: 'request-gallery-data' });
  const [{ width, height }] = photoPanel.posted.at(-1).images;
  assert.deepEqual([width, height], [20, 30]);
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

test('a gallery displays subfolders up to the chosen depth, and remembers it', async () => {
  const folder = path.join(workDirectory, 'tree');
  const icon = path.join(ROOT, 'assets', 'icon.png');
  const add = (...parts) => {
    const filePath = path.join(folder, ...parts);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.copyFileSync(icon, filePath);
    return filePath;
  };
  ['b.png', 'sub/a.png', 'sub/deep/c.png', 'node_modules/x.png', '.hidden/y.png'].forEach((name) => add(...name.split('/')));

  const treePanel = await extension.openGallery(folder);
  const setDepth = async (target, value) => {
    await target.receive({ type: 'set-subfolder-depth', value });
    await waitFor(() => target.webview.html.includes(`data-subfolder-depth="${String(value)}"`));
  };
  const list = async () => {
    await treePanel.receive({ type: 'request-gallery-data' });
    return treePanel.posted.at(-1).images.map(({ folder: subfolder, name }) => `${subfolder}/${name}`).join();
  };
  // One level by default.
  assert.equal(await list(), 'sub/a.png,/b.png');
  assert.match(treePanel.webview.html, /data-subfolder-depth="1"/);
  await waitFor(async () => {
    await list();
    return treePanel.posted.at(-1).images.every((image) => image.type !== 'Loading...');
  });
  const deepCount = treePanel.posted.length;
  extension.reportFileChange(path.join(folder, 'sub', 'deep', 'c.png'));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(treePanel.posted.length, deepCount);

  await setDepth(treePanel, 0);
  assert.equal(await list(), '/b.png');
  await setDepth(treePanel, 2);
  assert.equal(await list(), 'sub/a.png,/b.png,sub/deep/c.png');
  await setDepth(treePanel, -1);
  assert.equal(await list(), 'sub/a.png,/b.png,sub/deep/c.png');

  // Images and folders changed outside the extension.
  extension.reportFileChange(add('sub', 'd.png'));
  await waitFor(async () => (await list()).endsWith(',sub/d.png'));
  add('moved', 'e.png');
  extension.reportFileChange(path.join(folder, 'moved'));
  await waitFor(async () => (await list()).endsWith(',moved/e.png'));
  const before = treePanel.posted.length;
  extension.reportFileChange(add('node_modules', 'z.png'));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(treePanel.posted.length, before);

  // The viewer follows the image into another folder, and selects it in the gallery.
  const order = [0, 1, 2, 3, 4];
  await treePanel.receive({ type: 'open-image', index: 0, navigationOrderIndexes: order });
  await waitFor(() => extension.openedPanels.at(-1)?.documentPath === path.join(folder, 'sub', 'a.png'));
  const viewer = extension.openedPanels.at(-1);
  viewer.receive({ type: 'navigate-gallery-image', direction: 'next' });
  await waitFor(() => viewer.webview.html.includes('alt="b.png"'));
  assert.doesNotMatch(/<img id="preview-image"[^>]*>/.exec(viewer.webview.html)[0], /data:/);
  assert.equal(treePanel.posted.filter(({ type }) => type === 'select-image').at(-1).filePath, path.join(folder, 'b.png'));
  await sharp({ create: { width: 7, height: 5, channels: 3, background: 'red' } }).png().toFile(path.join(folder, 'b.png'));
  extension.reportFileChange(path.join(folder, 'b.png'));
  await waitFor(() => /7 × 5/.test(viewer.webview.html));
  viewer.close();

  // The choice is kept for the next opening, and the cache of the subfolders when they are hidden.
  treePanel.close();
  const reopened = await extension.openGallery(folder);
  assert.match(reopened.webview.html, /data-subfolder-depth="-1"/);
  await setDepth(reopened, 0);
  await reopened.receive({ type: 'request-gallery-data' });
  assert.deepEqual(reopened.posted.at(-1).images.map(({ name }) => name), ['b.png']);
  await new Promise((resolve) => setTimeout(resolve, 400));
  const subfolderCache = path.join(path.dirname(cacheFile), `${createHash('sha1').update(path.join(folder, 'sub')).digest('hex')}.jsonl`);
  assert.deepEqual(Array.from((await readCacheFile(subfolderCache)).keys(), (file) => path.basename(file)).sort(), ['a.png', 'd.png']);
  reopened.close();
});
