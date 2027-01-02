/**
 * Rotations, mirrors and crops applied to the preview only.
 */

/**
 * Normalizes quarter-turn values to a value in the [0..3] range.
 *
 * @param quarterTurns Requested quarter-turn count.
 * @returns Normalized quarter-turn count.
 */
function normalizeQuarterTurns(quarterTurns) {
  const normalizedTurns = Number.parseInt(String(quarterTurns), 10);
  if (!Number.isFinite(normalizedTurns)) {
    return 0;
  }

  return ((normalizedTurns % 4) + 4) % 4;
}

/**
 * Loads an image source in memory so it can be drawn to a canvas.
 *
 * @param source Image source URI.
 * @returns Promise resolved with the loaded image element.
 */
function loadImageForTransform(source) {
  return new Promise((resolve, reject) => {
    const sourceImage = new Image();
    sourceImage.addEventListener('load', () => resolve(sourceImage), { once: true });
    sourceImage.addEventListener('error', () => reject(new Error('Unable to load image for transform.')), { once: true });
    // Webview resources must be loaded with CORS for the canvas to be readable.
    sourceImage.crossOrigin = 'anonymous';
    sourceImage.src = source;
  });
}

/**
 * Creates a canvas populated from a source image.
 *
 * @param {HTMLImageElement | HTMLCanvasElement} sourceImage Source image to draw.
 * @returns {HTMLCanvasElement} Canvas containing the source pixels.
 */
function createCanvasFromImage(sourceImage) {
  const canvas = document.createElement('canvas');
  canvas.width = sourceImage.naturalWidth || sourceImage.width;
  canvas.height = sourceImage.naturalHeight || sourceImage.height;

  const context = canvas.getContext('2d');
  if (context) {
    context.drawImage(sourceImage, 0, 0);
  }

  return canvas;
}

/**
 * Applies one preview transform operation to a source canvas and returns the resulting canvas.
 *
 * @param {HTMLCanvasElement} sourceCanvas Current source canvas.
 * @param {{ kind: 'rotate' | 'mirror' | 'crop'; quarterTurnDelta?: number; axis?: 'horizontal' | 'vertical'; left?: number; top?: number; width?: number; height?: number }} operation
 *   Operation to apply.
 * @returns {HTMLCanvasElement} Resulting canvas.
 */
function applyTransformOperationToCanvas(sourceCanvas, operation) {
  if (!(sourceCanvas instanceof HTMLCanvasElement) || !operation || typeof operation.kind !== 'string') {
    return sourceCanvas;
  }

  if (operation.kind === 'crop') {
    const left = clamp(Math.round(Number(operation.left)), 0, Math.max(0, sourceCanvas.width - 1));
    const top = clamp(Math.round(Number(operation.top)), 0, Math.max(0, sourceCanvas.height - 1));
    const requestedWidth = Math.round(Number(operation.width));
    const requestedHeight = Math.round(Number(operation.height));
    const width = clamp(requestedWidth, 1, Math.max(1, sourceCanvas.width - left));
    const height = clamp(requestedHeight, 1, Math.max(1, sourceCanvas.height - top));
    const nextCanvas = document.createElement('canvas');
    nextCanvas.width = width;
    nextCanvas.height = height;
    const nextContext = nextCanvas.getContext('2d');

    if (!nextContext) {
      return sourceCanvas;
    }

    nextContext.drawImage(sourceCanvas, left, top, width, height, 0, 0, width, height);
    return nextCanvas;
  }

  const normalizedQuarterTurns = operation.kind === 'rotate'
    ? normalizeQuarterTurns(operation.quarterTurnDelta)
    : 0;
  const quarterTurnIsOdd = normalizedQuarterTurns % 2 === 1;
  const nextCanvas = document.createElement('canvas');
  nextCanvas.width = quarterTurnIsOdd ? sourceCanvas.height : sourceCanvas.width;
  nextCanvas.height = quarterTurnIsOdd ? sourceCanvas.width : sourceCanvas.height;

  const nextContext = nextCanvas.getContext('2d');
  if (!nextContext) {
    return sourceCanvas;
  }

  nextContext.translate(nextCanvas.width / 2, nextCanvas.height / 2);
  if (operation.kind === 'rotate' && normalizedQuarterTurns !== 0) {
    nextContext.rotate(normalizedQuarterTurns * (Math.PI / 2));
  } else if (operation.kind === 'mirror') {
    if (operation.axis === 'horizontal') {
      nextContext.scale(-1, 1);
    } else if (operation.axis === 'vertical') {
      nextContext.scale(1, -1);
    }
  }

  nextContext.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2);
  return nextCanvas;
}

/**
 * Builds a transformed image source from a base source.
 *
 * @param source Base image source URI.
 * @param {Array<{ kind: 'rotate' | 'mirror' | 'crop'; quarterTurnDelta?: number; axis?: 'horizontal' | 'vertical'; left?: number; top?: number; width?: number; height?: number }>} operations
 *   Transform operations to apply in order.
 * @returns Promise resolved with the transformed source URI.
 */
async function buildTransformedImageSource(source, operations) {
  if (typeof source !== 'string' || source.length === 0) {
    return source;
  }

  if (!Array.isArray(operations) || operations.length === 0) {
    return source;
  }

  try {
    const sourceImage = await loadImageForTransform(source);
    let canvas = createCanvasFromImage(sourceImage);
    for (const operation of operations) {
      canvas = applyTransformOperationToCanvas(canvas, operation);
    }

    return canvas.toDataURL('image/png');
  } catch {
    return source;
  }
}

/**
 * Applies the current transform stack to the main and comparison preview images.
 *
 * @returns Promise resolved when sources are updated.
 */
async function applyImageTransformToPreview() {
  if (!image) {
    return;
  }

  const nextRenderToken = imageTransformRenderToken + 1;
  imageTransformRenderToken = nextRenderToken;

  const nextMainSource = await buildTransformedImageSource(originalImageSource, imageTransformOperations);
  const nextCompareSource = originalCompareImageSource
    ? await buildTransformedImageSource(originalCompareImageSource, imageTransformOperations)
    : '';

  if (nextRenderToken !== imageTransformRenderToken) {
    return;
  }

  if (nextMainSource) {
    image.setAttribute('src', nextMainSource);
  }

  if (compareImage) {
    if (nextCompareSource) {
      compareImage.setAttribute('src', nextCompareSource);
    } else {
      compareImage.removeAttribute('src');
    }
  }
}

/**
 * Shows the image as it is on disk again, after an edit could not be saved.
 */
function discardPreviewTransforms() {
  imageTransformOperations = [];
  imageTransformRedoOperations = [];
  updateTransformHistoryButtonsState();
  void applyImageTransformToPreview();
}

/**
 * Rotates the preview image by 90-degree increments.
 *
 * @param quarterTurnDelta Rotation delta in quarter-turns.
 */
function rotatePreviewImage(quarterTurnDelta) {
  imageTransformOperations.push({ kind: 'rotate', quarterTurnDelta });
  imageTransformRedoOperations = [];
  updateTransformHistoryButtonsState();
  void applyImageTransformToPreview();
}

/**
 * Mirrors the preview image around the vertical axis (left/right swap).
 */
function mirrorPreviewImageHorizontally() {
  imageTransformOperations.push({ kind: 'mirror', axis: 'horizontal' });
  imageTransformRedoOperations = [];
  updateTransformHistoryButtonsState();
  void applyImageTransformToPreview();
}

/**
 * Mirrors the preview image around the horizontal axis (top/bottom swap).
 */
function mirrorPreviewImageVertically() {
  imageTransformOperations.push({ kind: 'mirror', axis: 'vertical' });
  imageTransformRedoOperations = [];
  updateTransformHistoryButtonsState();
  void applyImageTransformToPreview();
}

/**
 * Disables the edits that cannot be saved to the format of the file. They stay available as a
 * preview when edits are not saved.
 */
function updateEditButtonsAvailability() {
  const unsavableEdits = saveEditsToOriginalFile ? layoutElement?.dataset.unsavableEdits : '';
  for (const button of [rotateLeftButton, rotateRightButton, mirrorHorizontalButton, mirrorVerticalButton, cropAutoButton]) {
    if (!button) {
      continue;
    }

    const isCrop = button === cropAutoButton;
    button.dataset.label ??= button.title;
    const { label } = button.dataset;
    button.disabled = unsavableEdits === 'all' || (unsavableEdits === 'crop' && isCrop);
    button.title = button.disabled
      ? `${label}: cannot be saved to ${isCrop && unsavableEdits === 'crop' ? 'an SVG' : 'an ICO'} file`
      : label;
  }
}

/**
 * Updates undo/redo buttons to reflect local and persisted transform history.
 */
function updateTransformHistoryButtonsState() {
  const canUndoLocalTransform = imageTransformOperations.length > 0;
  const canRedoLocalTransform = imageTransformRedoOperations.length > 0;

  if (transformUndoButton) {
    transformUndoButton.disabled = !cropMode && !canUndoLocalTransform && !persistedUndoAvailable;

    let undoTitle = 'Undo last transform';
    if (cropMode) {
      undoTitle = 'Reset crop selection';
    } else if (canUndoLocalTransform) {
      undoTitle = 'Undo last preview transform';
    } else if (persistedUndoAvailable) {
      undoTitle = 'Undo last saved edit';
    }

    transformUndoButton.title = undoTitle;
    transformUndoButton.setAttribute('aria-label', undoTitle);
  }

  if (transformRedoButton) {
    transformRedoButton.disabled = cropMode || (!canRedoLocalTransform && !persistedRedoAvailable);

    let redoTitle = 'Redo last transform';
    if (canRedoLocalTransform) {
      redoTitle = 'Redo last preview transform';
    } else if (persistedRedoAvailable) {
      redoTitle = 'Redo last saved edit';
    }

    transformRedoButton.title = redoTitle;
    transformRedoButton.setAttribute('aria-label', redoTitle);
  }
}

/**
 * Resets the current crop draft or undoes the last local preview transform.
 */
function resetCropOrUndoLastTransform() {
  if (cropMode) {
    resetCropDraftBounds();
    return;
  }

  if (imageTransformOperations.length > 0) {
    const lastOperation = imageTransformOperations.pop();
    if (lastOperation) {
      imageTransformRedoOperations.push(lastOperation);
    }
    updateTransformHistoryButtonsState();
    void applyImageTransformToPreview();
    return;
  }

  if (!persistedUndoAvailable || !saveEditsToOriginalFile) {
    return;
  }

  persistedUndoAvailable = false;
  persistedRedoAvailable = false;
  updateTransformHistoryButtonsState();
  vscode?.postMessage({ type: 'undo-image-edit' });
}

/**
 * Reapplies the most recently undone local or persisted transform.
 */
function redoLastTransform() {
  if (cropMode) {
    return;
  }

  if (imageTransformRedoOperations.length > 0) {
    const nextOperation = imageTransformRedoOperations.pop();
    if (!nextOperation) {
      return;
    }

    imageTransformOperations.push(nextOperation);
    updateTransformHistoryButtonsState();
    void applyImageTransformToPreview();
    return;
  }

  if (!persistedRedoAvailable || !saveEditsToOriginalFile) {
    return;
  }

  persistedUndoAvailable = false;
  persistedRedoAvailable = false;
  updateTransformHistoryButtonsState();
  vscode?.postMessage({ type: 'redo-image-edit' });
}
