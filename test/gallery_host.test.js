/**
 * Tests the gallery on the extension host side: metadata loading and file deletion.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { ROOT, activateExtension, waitFor } = require('./fake_vscode.js');

const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'image-inspector-test-'));
const galleryDirectory = path.join(workDirectory, 'gallery');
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
