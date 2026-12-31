/**
 * Tests the gallery on the extension host side: metadata loading and file deletion.
 */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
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
  cacheFile = path.join(cacheDirectory, `${createHash('sha1').update(galleryDirectory).digest('hex')}.json`);
  const staleEntry = {
    versionKey: '', name: 'gone.png', type: 'PNG', size: 1, width: 1, height: 1, mtimeMs: 1, thumbUrl: '', sortMtimeMs: 1
  };
  fs.mkdirSync(cacheDirectory, { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify({ version: 1, items: { [inGallery('gone.png')]: staleEntry } }));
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

test('missing files are removed from the disk cache', async () => {
  let names = [];
  await waitFor(() => {
    try {
      names = Object.keys(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).items).map((file) => path.basename(file));
    } catch {
      // The file is being written.
    }
    return names.includes('d.png');
  });
  assert.deepEqual(names.sort(), ['a.png', 'b.png', 'c.png', 'd.png']);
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

test('overlapping deletions use the trash and target the right files', async () => {
  void panel.receive({ type: 'remove-image', filePaths: [inGallery('a.png')] });
  void panel.receive({ type: 'remove-image', filePaths: [inGallery('b.png'), path.join(workDirectory, 'other.png')] });
  assert.equal(await listNames(), 'c.png,d.png,unreadable.png');
  await waitFor(() => extension.deletions.length === 2);
  assert.deepEqual(extension.deletions, [{ name: 'a.png', useTrash: true }, { name: 'b.png', useTrash: true }]);
  assert.ok(fs.existsSync(inGallery('c.png')));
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
