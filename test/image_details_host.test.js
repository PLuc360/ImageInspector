/**
 * Tests saved edits on the extension host side: rotation, undo, redo and SVG rewriting.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const sharp = require('sharp');
const { encodeBmp } = require('../out/bmpFile.js');
const { EditHistory } = require('../out/editHistory.js');
const { activateExtension, waitFor } = require('./fake_vscode.js');

let getRenameError;

const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'image-inspector-details-'));
let extension;

/** @param {string} name File name. @returns {string} Path inside the work directory. */
const inWork = (name) => path.join(workDirectory, name);

/**
 * Sends one message and waits until the page is rendered again.
 *
 * @param {object} panel Fake panel.
 * @param {object} message Webview message.
 */
async function sendAndWaitForRender(panel, message) {
  panel.webview.html = '';
  panel.receive(message);
  await waitFor(() => panel.webview.html !== '');
}

before(() => {
  extension = activateExtension(inWork('storage'));
  extension.settings.saveEditsToOriginalFile = true;
  // Requires the fake VS Code API.
  ({ getRenameError } = require('../out/imageFileActions.js'));
});

after(() => fs.rmSync(workDirectory, { recursive: true, force: true }));

test('saved edits can be undone and redone byte for byte', async () => {
  const filePath = inWork('image.png');
  await sharp({ create: { width: 30, height: 20, channels: 3, background: 'red' } }).png().toFile(filePath);
  const original = fs.readFileSync(filePath);
  const panel = await extension.openImage(filePath);
  assert.match(panel.webview.html, /30 × 20/);

  await sendAndWaitForRender(panel, { type: 'rotate-image', direction: 'left' });
  const rotated = fs.readFileSync(filePath);
  assert.match(panel.webview.html, /20 × 30/);
  assert.match(panel.webview.html, /data-can-undo-persisted-edit="true"/);
  assert.match(panel.webview.html, /data-can-redo-persisted-edit="false"/);

  await sendAndWaitForRender(panel, { type: 'undo-image-edit' });
  assert.ok(fs.readFileSync(filePath).equals(original));
  assert.match(panel.webview.html, /data-can-undo-persisted-edit="false"/);
  assert.match(panel.webview.html, /data-can-redo-persisted-edit="true"/);

  await sendAndWaitForRender(panel, { type: 'redo-image-edit' });
  assert.ok(fs.readFileSync(filePath).equals(rotated));
});

test('the edit history is bounded per file and in total size', () => {
  const history = new EditHistory(100);
  for (let edit = 0; edit < 25; edit += 1) {
    history.recordEdit('a', Buffer.from([edit]));
  }
  let undoCount = 0;
  for (; history.peek('undo', 'a'); undoCount += 1) {
    history.recordRestore('undo', 'a', Buffer.alloc(1));
  }
  assert.equal(undoCount, 20);

  history.recordEdit('b', Buffer.alloc(90));
  history.recordEdit('c', Buffer.alloc(200));
  assert.equal(history.peek('undo', 'b'), undefined);
  assert.equal(history.peek('undo', 'c').length, 200);
});

test('images are loaded from their webview URI, refreshed after each edit', async () => {
  const filePath = inWork('uri #1.png');
  await sharp({ create: { width: 3, height: 2, channels: 3, background: 'red' } }).png().toFile(filePath);
  const panel = await extension.openImage(filePath);
  const readSource = () => /id="preview-image"[^>]* src="([^"]+)"/.exec(panel.webview.html)[1];
  const source = readSource();
  assert.match(source, /uri%20%231\.png\?v=/);
  assert.doesNotMatch(panel.webview.html, /data:image/);
  await sendAndWaitForRender(panel, { type: 'rotate-image', direction: 'left' });
  assert.notEqual(readSource(), source);
});

test('an image modified by another program is refreshed once', async () => {
  const filePath = inWork('external.png');
  const write = (width) => sharp({ create: { width, height: 9, channels: 3, background: 'red' } }).png().toFile(filePath);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 600));
  await write(11);
  const panel = await extension.openImage(filePath);

  // File versions rely on the modification time, stored in milliseconds here.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await write(12);
  extension.reportFileChange(filePath);
  await waitFor(() => /12 × 9/.test(panel.webview.html));

  // Unchanged, unfinished and removed files keep the displayed page.
  const { html } = panel.webview;
  extension.reportFileChange(filePath);
  await settle();
  fs.writeFileSync(filePath, 'partial');
  extension.reportFileChange(filePath);
  await settle();
  fs.unlinkSync(filePath);
  extension.reportFileChange(filePath);
  await settle();
  assert.equal(panel.webview.html, html);

  const watcherCount = extension.fileWatchers.size;
  panel.close();
  assert.equal(extension.fileWatchers.size, watcherCount - 1);
});

test('rapid edits on one file are applied in order', async () => {
  const filePath = inWork('queue.png');
  await sharp({ create: { width: 50, height: 40, channels: 3, background: 'blue' } }).png().toFile(filePath);
  const panel = await extension.openImage(filePath);
  panel.receive({ type: 'crop-image', bounds: { left: 0, top: 0, width: 30, height: 10 } });
  panel.receive({ type: 'rotate-image', direction: 'right' });
  panel.receive({ type: 'crop-image', bounds: { left: 0, top: 0, width: 8, height: 25 } });
  await waitFor(() => /8 × 25/.test(panel.webview.html));
});

test('the page is told when an edit cannot be saved', async () => {
  const filePath = inWork('crop.svg');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>';
  fs.writeFileSync(filePath, svg);
  const panel = await extension.openImage(filePath);
  panel.receive({ type: 'crop-image', bounds: { left: 0, top: 0, width: 5, height: 5 } });
  await waitFor(() => panel.posted.some((message) => message.type === 'image-edit-failed'));
  assert.equal(fs.readFileSync(filePath, 'utf8'), svg);
});

test('the comparison is kept after edits, swapped and forgotten', async () => {
  const [first, second, third] = ['compare a.png', 'compare b.png', 'compare c.png'].map(inWork);
  for (const [filePath, width] of [[first, 31], [second, 32], [third, 33]]) {
    await sharp({ create: { width, height: 21, channels: 3, background: 'red' } }).png().toFile(filePath);
  }
  await extension.provider.openImageFromGallery([first, second, third].map((filePath) => ({ filePath })), 0, [0, 1, 2]);
  const panel = extension.openedPanels.at(-1);
  const readComparison = () => {
    const json = /data-comparison="([^"]*)"/.exec(panel.webview.html)[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&');
    return json && JSON.parse(json);
  };
  const summarize = ({ label, mode, orientation }) => [label, mode, orientation];
  assert.equal(readComparison(), '');

  extension.pickedPath = second;
  panel.receive({ type: 'pick-compare-image', mode: 'difference' });
  await waitFor(() => panel.posted.at(-1)?.type === 'set-compare-image');
  const sent = panel.posted.at(-1);
  assert.deepEqual(summarize(sent), ['compare b.png', 'difference', undefined]);
  assert.match(sent.source, /compare%20b\.png\?v=/);
  assert.match(sent.sizeText, /^[\d.]+ B$/);

  panel.receive({ type: 'set-compare-view', mode: 'split', orientation: 'horizontal' });
  await sendAndWaitForRender(panel, { type: 'rotate-image', direction: 'left' });
  assert.match(panel.webview.html, /21 × 31/);
  assert.deepEqual(summarize(readComparison()), ['compare b.png', 'split', 'horizontal']);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await sharp({ create: { width: 34, height: 21, channels: 3, background: 'red' } }).png().toFile(first);
  panel.webview.html = '';
  extension.reportFileChange(first);
  await waitFor(() => panel.webview.html !== '');
  assert.deepEqual(summarize(readComparison()), ['compare b.png', 'split', 'horizontal']);

  // The swapped image is the one that is edited.
  await sendAndWaitForRender(panel, { type: 'swap-compare-images' });
  assert.match(panel.webview.html, /32 × 21/);
  assert.match(panel.webview.html, /data-gallery-navigation-position-label="2 \/ 3"/);
  assert.equal(panel.title, 'compare b.png');
  assert.deepEqual(summarize(readComparison()), ['compare a.png', 'split', 'horizontal']);
  const unchanged = fs.readFileSync(first);
  await sendAndWaitForRender(panel, { type: 'rotate-image', direction: 'left' });
  assert.match(panel.webview.html, /21 × 32/);
  assert.ok(fs.readFileSync(first).equals(unchanged));

  await sendAndWaitForRender(panel, { type: 'navigate-gallery-image', direction: 'next' });
  assert.equal(readComparison(), '');
  extension.pickedPath = second;
  panel.receive({ type: 'pick-compare-image' });
  await waitFor(() => panel.posted.length > 1 && panel.posted.at(-1) !== sent);
  panel.receive({ type: 'clear-compare-image' });
  await sendAndWaitForRender(panel, { type: 'rotate-image', direction: 'left' });
  assert.equal(readComparison(), '');

  // A removed file no longer prevents the displayed image from being refreshed.
  panel.receive({ type: 'pick-compare-image' });
  const count = panel.posted.length;
  await waitFor(() => panel.posted.length > count);
  fs.unlinkSync(second);
  await sendAndWaitForRender(panel, { type: 'rotate-image', direction: 'left' });
  assert.equal(readComparison(), '');
});

test('deleting the displayed image shows the next one, then closes the last tab', async () => {
  const names = ['a', 'b', 'c'].map((name) => inWork(`delete-${name}.png`));
  for (const filePath of names) {
    await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toFile(filePath);
  }
  const isShown = (panel, filePath) => panel.webview.html.includes(`alt="${path.basename(filePath)}"`);
  await extension.provider.openImageFromGallery(names.map((filePath) => ({ filePath })), 1, []);
  const first = extension.openedPanels.at(-1);

  // This tab was opened for the deleted file, so VS Code would close it.
  first.receive({ type: 'delete-image', filePath: names[1] });
  await waitFor(() => !fs.existsSync(names[1]));
  const second = extension.openedPanels.at(-1);
  assert.ok(first.disposed && second !== first && isShown(second, names[2]));

  // The page still shows the previous image: its requests must not reach the next one.
  second.receive({ type: 'delete-image', filePath: names[1] });
  second.receive({ type: 'navigate-gallery-image', direction: 'prev' });
  await waitFor(() => isShown(second, names[0]));
  assert.ok(fs.existsSync(names[2]));

  second.receive({ type: 'delete-image', filePath: names[0] });
  await waitFor(() => !fs.existsSync(names[0]));
  assert.ok(!second.disposed && isShown(second, names[2]));

  second.receive({ type: 'delete-image', filePath: names[2] });
  await waitFor(() => second.disposed);
  assert.ok(!fs.existsSync(names[2]));
});

test('the neighbors of the displayed image are prepared', async (context) => {
  const names = ['a', 'b', 'c'].map((name) => inWork(`neighbor-${name}.tif`));
  for (const filePath of names) {
    await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } })
      .withExif({ IFD0: { Model: 'Test <camera>' } }).tiff().toFile(filePath);
  }
  await extension.provider.openImageFromGallery(names.map((filePath) => ({ filePath })), 1, []);
  const panel = extension.openedPanels.at(-1);

  const readFile = context.mock.method(fs.promises, 'readFile');
  const readPaths = () => readFile.mock.calls.map((call) => call.arguments[0]);
  panel.receive({ type: 'image-displayed', filePath: names[1] });
  // The metadata, then the conversion to PNG.
  await waitFor(() => readPaths().length === 4);
  assert.deepEqual(readPaths(), [names[2], names[2], names[0], names[0]]);
  await waitFor(async () => {
    panel.receive({ type: 'navigate-gallery-image', direction: 'next' });
    return panel.webview.html.includes('alt="neighbor-c.tif"');
  });
  assert.equal(readPaths().length, 4);
});

test('an image is renamed without replacing another file or changing its format', async () => {
  const [oldPath, newPath, otherPath] = ['old.png', 'new.png', 'other.png'].map(inWork);
  await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toFile(oldPath);
  fs.copyFileSync(oldPath, otherPath);
  assert.match(await getRenameError(oldPath, 'other.png'), /already exists/);
  assert.match(await getRenameError(oldPath, 'new.jpg'), /extension/);
  assert.match(await getRenameError(oldPath, '../new.png'), /not allowed/);
  assert.equal(await getRenameError(oldPath, 'OLD.png'), undefined);

  await extension.provider.openImageFromGallery([{ filePath: otherPath }, { filePath: oldPath }], 0, []);
  const panel = extension.openedPanels.at(-1);
  panel.receive({ type: 'navigate-gallery-image', direction: 'next' });
  await waitFor(() => panel.webview.html.includes('alt="old.png"'));
  extension.newName = 'new.png';
  panel.receive({ type: 'rename-image', filePath: oldPath });
  await waitFor(() => panel.webview.html.includes('alt="new.png"'));
  assert.ok(fs.existsSync(newPath) && !fs.existsSync(oldPath));
  assert.match(panel.webview.html, /data-gallery-navigation-position-label="2 \/ 2"/);

  panel.receive({ type: 'copy-image-paths', filePath: newPath });
  assert.equal(extension.clipboard, newPath);
});

test('BMP files are displayed, described and edited', async () => {
  const filePath = inWork('image.bmp');
  fs.writeFileSync(filePath, encodeBmp({ width: 3, height: 2, channels: 3, pixels: Buffer.alloc(18, 200), pixelsPerMeter: 3780 }));
  const panel = await extension.openImage(filePath);
  assert.match(panel.webview.html, /<th>Type<\/th><td>BMP<\/td>/);
  assert.match(panel.webview.html, /<th>DPI<\/th><td>96<\/td>/);
  assert.match(panel.webview.html, /3 × 2/);
  await sendAndWaitForRender(panel, { type: 'rotate-image', direction: 'left' });
  assert.match(panel.webview.html, /2 × 3/);
  assert.equal(fs.readFileSync(filePath, 'latin1').slice(0, 2), 'BM');
});

test('the dimensions are those of the image as displayed', async () => {
  const image = () => sharp({ create: { width: 30, height: 20, channels: 3, background: 'red' } });
  for (const [format, source] of [['jpeg', /src="file:/], ['webp', /src="data:image\/png/]]) {
    const filePath = inWork(`rotated.${format}`);
    await image().withMetadata({ orientation: 6 }).toFormat(format).toFile(filePath);
    const { html } = (await extension.openImage(filePath)).webview;
    assert.match(html, /20 × 30/);
    // Browsers do not rotate WebP images.
    assert.match(/<img id="preview-image"[^>]*>/.exec(html)[0], source);
  }
  await image().webp().toFile(inWork('upright.webp'));
  assert.match((await extension.openImage(inWork('upright.webp'))).webview.html, /id="preview-image"[^>]* src="file:/);
});

test('SVG files are rotated as markup', async () => {
  const filePath = inWork('image.svg');
  fs.writeFileSync(filePath, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>');
  const panel = await extension.openImage(filePath);
  await sendAndWaitForRender(panel, { type: 'rotate-image', direction: 'right' });
  assert.match(fs.readFileSync(filePath, 'utf8'), /^<svg[^>]*width="20"[^>]*height="40"/);
  assert.match(panel.webview.html, /20 × 40/);
});
