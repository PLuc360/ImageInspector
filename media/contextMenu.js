/**
 * Image context menu shared by the gallery and Image Details.
 */

let activeImageContextMenu = null;

/** Label of the action showing a file in the system file manager. */
const REVEAL_IMAGE_LABEL = navigator.userAgent.includes('Windows')
  ? 'Reveal in File Explorer'
  : navigator.userAgent.includes('Mac') ? 'Reveal in Finder' : 'Open Containing Folder';

/**
 * Closes the opened context menu, if any.
 */
function closeImageContextMenu() {
  activeImageContextMenu?.remove();
  activeImageContextMenu = null;
}

/**
 * Handles the keyboard inside the menu, so arrows do not change the displayed image.
 *
 * @param {KeyboardEvent} event Keyboard event.
 */
function handleImageContextMenuKeyDown(event) {
  const items = [...activeImageContextMenu.querySelectorAll('button')];
  const position = items.indexOf(document.activeElement);
  const moves = { ArrowDown: position + 1, ArrowUp: position - 1, Home: 0, End: items.length - 1 };
  if (event.key in moves) {
    items.at(moves[event.key] % items.length).focus();
  } else if (event.key === 'Escape' || event.key === 'Tab') {
    closeImageContextMenu();
  } else if (event.key === 'Enter' || event.key === ' ') {
    // The browser clicks the focused item.
    event.stopPropagation();
    return;
  } else if (!event.key.startsWith('Arrow')) {
    // Other shortcuts keep working, such as Delete.
    closeImageContextMenu();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
}

/**
 * Opens a context menu near the pointer.
 *
 * @param {MouseEvent} event Context menu event.
 * @param {Array<{ label: string, shortcut?: string, run: () => void } | null>} entries Menu items, null being a separator.
 */
function showImageContextMenu(event, entries) {
  event.preventDefault();
  closeImageContextMenu();

  const menu = document.createElement('div');
  menu.className = 'image-context-menu';
  menu.setAttribute('role', 'menu');
  for (const entry of entries) {
    if (!entry) {
      menu.append(document.createElement('hr'));
      continue;
    }

    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.append(entry.label);
    if (entry.shortcut) {
      const shortcut = document.createElement('kbd');
      shortcut.textContent = entry.shortcut;
      item.append(shortcut);
    }
    item.addEventListener('click', (clickEvent) => {
      clickEvent.stopPropagation();
      closeImageContextMenu();
      entry.run();
    });
    item.addEventListener('pointerenter', () => item.focus());
    menu.append(item);
  }
  menu.addEventListener('keydown', handleImageContextMenuKeyDown);
  menu.addEventListener('contextmenu', (menuEvent) => menuEvent.preventDefault());
  document.body.append(menu);
  activeImageContextMenu = menu;

  const margin = 8;
  const left = Math.min(event.clientX, window.innerWidth - menu.offsetWidth - margin);
  const top = Math.min(event.clientY, window.innerHeight - menu.offsetHeight - margin);
  menu.style.left = `${String(Math.max(margin, left))}px`;
  menu.style.top = `${String(Math.max(margin, top))}px`;
  menu.querySelector('button').focus({ preventScroll: true });
}

/**
 * Loads an image so its pixels can be read.
 *
 * @param {string} source Image URI.
 * @returns {Promise<HTMLImageElement>} Loaded image.
 */
function loadImageForCopy(source) {
  return new Promise((resolve, reject) => {
    const loadedImage = new Image();
    loadedImage.crossOrigin = 'anonymous';
    loadedImage.addEventListener('load', () => resolve(loadedImage));
    loadedImage.addEventListener('error', () => reject(new Error('The image cannot be loaded.')));
    loadedImage.src = source;
  });
}

/**
 * Converts an image to PNG, the format accepted by the clipboard.
 *
 * @param {HTMLImageElement} sourceImage Loaded image.
 * @returns {Promise<Blob>} PNG data.
 */
async function renderImageAsPng(sourceImage) {
  const canvas = document.createElement('canvas');
  canvas.width = sourceImage.naturalWidth;
  canvas.height = sourceImage.naturalHeight;
  canvas.getContext('2d').drawImage(sourceImage, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    throw new Error('The image is empty or too large.');
  }
  return blob;
}

/**
 * Copies an image to the clipboard and reports the result to the extension.
 *
 * The clipboard is accessed right away, while the click still allows it.
 *
 * @param {Promise<HTMLImageElement>} imagePromise Image being loaded.
 * @param {{ postMessage: (message: object) => void } | undefined} api VS Code API.
 */
async function copyImageToClipboard(imagePromise, api) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': imagePromise.then(renderImageAsPng) })]);
    api?.postMessage({ type: 'copy-image-result' });
  } catch (error) {
    api?.postMessage({ type: 'copy-image-result', error: String(error?.message ?? error) });
  }
}

window.addEventListener('pointerdown', (event) => {
  if (!(event.target instanceof Element && event.target.closest('.image-context-menu'))) {
    closeImageContextMenu();
  }
}, true);
window.addEventListener('scroll', closeImageContextMenu, true);
window.addEventListener('resize', closeImageContextMenu);
window.addEventListener('blur', closeImageContextMenu);
