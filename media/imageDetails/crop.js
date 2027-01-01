/**
 * Crop mode: automatic detection, selection box and handles.
 */

/**
 * Returns the RGBA channels for a pixel within a linear pixel buffer.
 *
 * @param {Uint8ClampedArray} pixelData Source pixel data.
 * @param {number} imageWidth Image width in pixels.
 * @param {number} x Pixel X coordinate.
 * @param {number} y Pixel Y coordinate.
 * @returns {[number, number, number, number]} RGBA tuple.
 */
function getRgbaAt(pixelData, imageWidth, x, y) {
  const offset = (y * imageWidth + x) * 4;
  return [
    pixelData[offset],
    pixelData[offset + 1],
    pixelData[offset + 2],
    pixelData[offset + 3]
  ];
}

/**
 * Returns whether two RGBA colors are similar enough to be treated as the same border color.
 *
 * @param {[number, number, number, number]} colorA First RGBA tuple.
 * @param {[number, number, number, number]} colorB Second RGBA tuple.
 * @param {number} tolerance Allowed absolute delta per channel.
 * @returns {boolean} True when both colors are within tolerance.
 */
function areRgbaColorsSimilar(colorA, colorB, tolerance) {
  return Math.abs(colorA[0] - colorB[0]) <= tolerance
    && Math.abs(colorA[1] - colorB[1]) <= tolerance
    && Math.abs(colorA[2] - colorB[2]) <= tolerance
    && Math.abs(colorA[3] - colorB[3]) <= tolerance;
}

/**
 * Returns whether most pixels in a row match the reference border color.
 *
 * @param {Uint8ClampedArray} pixelData Source pixel data.
 * @param {number} imageWidth Image width in pixels.
 * @param {number} rowIndex Row index to inspect.
 * @param {[number, number, number, number]} borderColor Reference border color.
 * @returns {boolean} True when the row behaves like a uniform border row.
 */
function isUniformBorderRow(pixelData, imageWidth, rowIndex, borderColor) {
  let matchingPixels = 0;

  for (let x = 0; x < imageWidth; x += 1) {
    if (areRgbaColorsSimilar(getRgbaAt(pixelData, imageWidth, x, rowIndex), borderColor, autoCropColorTolerance)) {
      matchingPixels += 1;
    }
  }

  return matchingPixels / imageWidth >= AUTO_CROP_BORDER_MATCH_RATIO;
}

/**
 * Returns whether most pixels in a column match the reference border color.
 *
 * @param {Uint8ClampedArray} pixelData Source pixel data.
 * @param {number} imageWidth Image width in pixels.
 * @param {number} imageHeight Image height in pixels.
 * @param {number} columnIndex Column index to inspect.
 * @param {[number, number, number, number]} borderColor Reference border color.
 * @returns {boolean} True when the column behaves like a uniform border column.
 */
function isUniformBorderColumn(pixelData, imageWidth, imageHeight, columnIndex, borderColor) {
  let matchingPixels = 0;

  for (let y = 0; y < imageHeight; y += 1) {
    if (areRgbaColorsSimilar(getRgbaAt(pixelData, imageWidth, columnIndex, y), borderColor, autoCropColorTolerance)) {
      matchingPixels += 1;
    }
  }

  return matchingPixels / imageHeight >= AUTO_CROP_BORDER_MATCH_RATIO;
}

/**
 * Detects an auto-crop rectangle by trimming a near-uniform border color from every side.
 *
 * @returns {{ left: number; top: number; width: number; height: number } | null} Crop bounds, or null when no border is detected.
 */
function detectAutoCropBounds() {
  if (!image || image.naturalWidth < 3 || image.naturalHeight < 3) {
    return null;
  }

  refreshPipetteImageBuffer();
  const bufferContext = ensurePipetteBufferContext();
  if (!bufferContext) {
    return null;
  }

  const imageWidth = image.naturalWidth;
  const imageHeight = image.naturalHeight;
  const pixelData = bufferContext.getImageData(0, 0, imageWidth, imageHeight).data;
  const borderReference = getRgbaAt(pixelData, imageWidth, 0, 0);
  const cornerPixels = [
    getRgbaAt(pixelData, imageWidth, imageWidth - 1, 0),
    getRgbaAt(pixelData, imageWidth, 0, imageHeight - 1),
    getRgbaAt(pixelData, imageWidth, imageWidth - 1, imageHeight - 1)
  ];

  if (!cornerPixels.every((cornerPixel) => areRgbaColorsSimilar(borderReference, cornerPixel, autoCropColorTolerance))) {
    return null;
  }

  const maxHorizontalTrim = Math.floor(imageWidth * AUTO_CROP_MAX_TRIM_RATIO);
  const maxVerticalTrim = Math.floor(imageHeight * AUTO_CROP_MAX_TRIM_RATIO);
  let top = 0;
  let bottom = imageHeight - 1;
  let left = 0;
  let right = imageWidth - 1;

  while (top < maxVerticalTrim && isUniformBorderRow(pixelData, imageWidth, top, borderReference)) {
    top += 1;
  }

  while (imageHeight - 1 - bottom < maxVerticalTrim && isUniformBorderRow(pixelData, imageWidth, bottom, borderReference)) {
    bottom -= 1;
  }

  while (left < maxHorizontalTrim && isUniformBorderColumn(pixelData, imageWidth, imageHeight, left, borderReference)) {
    left += 1;
  }

  while (imageWidth - 1 - right < maxHorizontalTrim && isUniformBorderColumn(pixelData, imageWidth, imageHeight, right, borderReference)) {
    right -= 1;
  }

  const hasDetectedBorder = top > 0 || bottom < imageHeight - 1 || left > 0 || right < imageWidth - 1;
  if (!hasDetectedBorder) {
    return null;
  }

  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  if (cropWidth < AUTO_CROP_MIN_CONTENT_SIZE || cropHeight < AUTO_CROP_MIN_CONTENT_SIZE) {
    return null;
  }

  return { left, top, width: cropWidth, height: cropHeight };
}

/**
 * Applies a crop transform to the current preview state.
 *
 * @param {{ left: number; top: number; width: number; height: number }} cropBounds Crop bounds in current image pixels.
 */
function cropPreviewImage(cropBounds) {
  if (!cropBounds || cropBounds.width <= 0 || cropBounds.height <= 0) {
    return;
  }

  imageTransformOperations.push({
    kind: 'crop',
    left: cropBounds.left,
    top: cropBounds.top,
    width: cropBounds.width,
    height: cropBounds.height
  });
  imageTransformRedoOperations = [];
  updateTransformHistoryButtonsState();
  void applyImageTransformToPreview();
}

/**
 * Toggles manual crop mode. The initial draft is prefilled from border auto-detection when possible.
 */
function triggerAutoCrop() {
  if (cropMode) {
    setCropMode(false);
    return;
  }

  enterCropModeWithDefaultBounds();
}

/**
 * Returns a full-image crop rectangle matching the current transformed image dimensions.
 *
 * @returns {{ left: number; top: number; width: number; height: number } | null} Full-image bounds.
 */
function getFullImageCropBounds() {
  if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    return null;
  }

  return {
    left: 0,
    top: 0,
    width: image.naturalWidth,
    height: image.naturalHeight
  };
}

/**
 * Clones a crop bounds object.
 *
 * @param {{ left: number; top: number; width: number; height: number } | null | undefined} bounds Source bounds.
 * @returns {{ left: number; top: number; width: number; height: number } | null} Cloned bounds.
 */
function cloneCropBounds(bounds) {
  if (!bounds) {
    return null;
  }

  return {
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height
  };
}

/**
 * Clamps crop bounds to the current image dimensions and enforces a minimum size.
 *
 * @param {{ left: number; top: number; width: number; height: number } | null | undefined} bounds Candidate bounds.
 * @returns {{ left: number; top: number; width: number; height: number } | null} Normalized bounds.
 */
function normalizeCropBounds(bounds) {
  const fullBounds = getFullImageCropBounds();
  if (!fullBounds || !bounds) {
    return fullBounds;
  }

  const minWidth = Math.min(CROP_MIN_SIZE, fullBounds.width);
  const minHeight = Math.min(CROP_MIN_SIZE, fullBounds.height);
  const left = clamp(Math.round(Number(bounds.left)), 0, fullBounds.width - minWidth);
  const top = clamp(Math.round(Number(bounds.top)), 0, fullBounds.height - minHeight);
  const width = clamp(Math.round(Number(bounds.width)), minWidth, fullBounds.width - left);
  const height = clamp(Math.round(Number(bounds.height)), minHeight, fullBounds.height - top);

  return {
    left,
    top,
    width,
    height
  };
}

/**
 * Returns whether crop bounds cover the whole image, meaning that nothing would be cropped.
 *
 * @param {{ left: number; top: number; width: number; height: number } | null} bounds Normalized crop bounds.
 * @returns {boolean} True when the bounds match the full image.
 */
function isFullImageCrop(bounds) {
  const fullBounds = getFullImageCropBounds();
  return !!bounds && !!fullBounds && bounds.width === fullBounds.width && bounds.height === fullBounds.height;
}

/**
 * Converts a client pointer position to natural image coordinates.
 *
 * @param {number} clientX Pointer X position in viewport coordinates.
 * @param {number} clientY Pointer Y position in viewport coordinates.
 * @returns {{ x: number; y: number } | null} Natural image coordinates.
 */
function getNaturalImagePointFromClient(clientX, clientY) {
  if (!image) {
    return null;
  }

  const imageRect = image.getBoundingClientRect();
  const currentZoom = getDisplayedZoom();
  if (currentZoom <= 0 || imageRect.width <= 0 || imageRect.height <= 0) {
    return null;
  }

  const clampedClientX = clamp(clientX, imageRect.left, imageRect.right);
  const clampedClientY = clamp(clientY, imageRect.top, imageRect.bottom);
  return {
    x: clamp((clampedClientX - imageRect.left) / currentZoom, 0, image.naturalWidth),
    y: clamp((clampedClientY - imageRect.top) / currentZoom, 0, image.naturalHeight)
  };
}

/**
 * Formats crop overlay coordinates using natural image pixels.
 *
 * @param {number} x Pixel X coordinate.
 * @param {number} y Pixel Y coordinate.
 * @returns {string} Readable coordinate label.
 */
function formatCropCoordinate(x, y) {
  return `(${String(Math.round(x))}, ${String(Math.round(y))})`;
}

/**
 * Updates crop overlay labels to match the current normalized crop bounds.
 *
 * @param {{ left: number; top: number; width: number; height: number } | null} bounds Active crop bounds.
 */
function updateCropSelectionOverlayLabels(bounds) {
  if (!bounds) {
    if (cropSelectionDimension) {
      cropSelectionDimension.textContent = '';
    }
    if (cropSelectionCoordinateNorthWest) {
      cropSelectionCoordinateNorthWest.textContent = '';
    }
    if (cropSelectionCoordinateNorthEast) {
      cropSelectionCoordinateNorthEast.textContent = '';
    }
    if (cropSelectionCoordinateSouthEast) {
      cropSelectionCoordinateSouthEast.textContent = '';
    }
    if (cropSelectionCoordinateSouthWest) {
      cropSelectionCoordinateSouthWest.textContent = '';
    }
    return;
  }

  const right = bounds.left + bounds.width;
  const bottom = bounds.top + bounds.height;

  if (cropSelectionDimension) {
    cropSelectionDimension.textContent = `${String(bounds.width)} × ${String(bounds.height)}`;
  }
  if (cropSelectionCoordinateNorthWest) {
    cropSelectionCoordinateNorthWest.textContent = formatCropCoordinate(bounds.left, bounds.top);
  }
  if (cropSelectionCoordinateNorthEast) {
    cropSelectionCoordinateNorthEast.textContent = formatCropCoordinate(right, bounds.top);
  }
  if (cropSelectionCoordinateSouthEast) {
    cropSelectionCoordinateSouthEast.textContent = formatCropCoordinate(right, bottom);
  }
  if (cropSelectionCoordinateSouthWest) {
    cropSelectionCoordinateSouthWest.textContent = formatCropCoordinate(bounds.left, bottom);
  }
}

/**
 * Toggles whether a crop overlay badge should be rendered inside the selection box.
 *
 * @param {HTMLElement | null} element Overlay badge element.
 * @param {boolean} shouldPlaceInside Whether the badge should be placed inside the crop box.
 */
function setCropOverlayLabelInsideState(element, shouldPlaceInside) {
  if (!element) {
    return;
  }

  element.classList.toggle('is-inside', shouldPlaceInside);
}

/**
 * Updates crop overlay badge placement depending on the current rendered selection size.
 *
 * @param {number} renderedWidth Current crop box width in rendered pixels.
 * @param {number} renderedHeight Current crop box height in rendered pixels.
 */
function updateCropSelectionOverlayPlacement(renderedWidth, renderedHeight) {
  const allLabels = [
    cropSelectionCoordinateNorthWest,
    cropSelectionCoordinateNorthEast,
    cropSelectionCoordinateSouthEast,
    cropSelectionCoordinateSouthWest,
    cropSelectionDimension
  ];

  const hasAllLabelElements = allLabels.every((labelElement) => labelElement instanceof HTMLElement);
  if (!hasAllLabelElements) {
    for (const labelElement of allLabels) {
      setCropOverlayLabelInsideState(labelElement, false);
    }
    return;
  }

  const northWestWidth = cropSelectionCoordinateNorthWest.offsetWidth;
  const northWestHeight = cropSelectionCoordinateNorthWest.offsetHeight;
  const northEastWidth = cropSelectionCoordinateNorthEast.offsetWidth;
  const northEastHeight = cropSelectionCoordinateNorthEast.offsetHeight;
  const southEastWidth = cropSelectionCoordinateSouthEast.offsetWidth;
  const southEastHeight = cropSelectionCoordinateSouthEast.offsetHeight;
  const southWestWidth = cropSelectionCoordinateSouthWest.offsetWidth;
  const southWestHeight = cropSelectionCoordinateSouthWest.offsetHeight;
  const dimensionWidth = cropSelectionDimension.offsetWidth;
  const dimensionHeight = cropSelectionDimension.offsetHeight;
  const margin = CROP_OVERLAY_LABEL_MARGIN_PX;

  const northWestRight = margin + northWestWidth;
  const northEastLeft = renderedWidth - margin - northEastWidth;
  const dimensionLeft = (renderedWidth - dimensionWidth) / 2;
  const dimensionRight = dimensionLeft + dimensionWidth;
  const southWestRight = margin + southWestWidth;
  const southEastLeft = renderedWidth - margin - southEastWidth;

  const topRowFits = dimensionLeft >= northWestRight
    && dimensionRight <= northEastLeft
    && northEastLeft >= northWestRight;
  const bottomRowFits = southEastLeft >= southWestRight;
  const verticalFits = renderedHeight >= northWestHeight + southWestHeight + (margin * 2);
  const dimensionFits = renderedWidth >= dimensionWidth + (margin * 2)
    && renderedHeight >= dimensionHeight + (margin * 2);
  const allInside = topRowFits
    && bottomRowFits
    && verticalFits
    && dimensionFits
    && renderedHeight >= northEastHeight + southEastHeight + (margin * 2)
    && renderedHeight >= dimensionHeight + southWestHeight + (margin * 2)
    && renderedHeight >= dimensionHeight + southEastHeight + (margin * 2);

  for (const labelElement of allLabels) {
    setCropOverlayLabelInsideState(labelElement, allInside);
  }
}

/**
 * Renders the crop selection box from the current draft bounds.
 */
function renderCropSelectionBox() {
  if (!previewContainer || !cropSelectionBox || !cropMode) {
    cropSelectionBox?.classList.add('is-hidden');
    return;
  }

  const normalizedBounds = normalizeCropBounds(cropDraftBounds);
  if (!normalizedBounds || !image) {
    cropSelectionBox.classList.add('is-hidden');
    return;
  }

  cropDraftBounds = normalizedBounds;

  const imageRect = image.getBoundingClientRect();
  const containerRect = previewContainer.getBoundingClientRect();
  const currentZoom = getDisplayedZoom();
  if (currentZoom <= 0 || imageRect.width <= 0 || imageRect.height <= 0) {
    cropSelectionBox.classList.add('is-hidden');
    return;
  }

  const left = imageRect.left - containerRect.left + normalizedBounds.left * currentZoom;
  const top = imageRect.top - containerRect.top + normalizedBounds.top * currentZoom;
  const width = Math.max(1, normalizedBounds.width * currentZoom);
  const height = Math.max(1, normalizedBounds.height * currentZoom);

  updateCropSelectionOverlayLabels(normalizedBounds);
  cropSelectionBox.style.left = `${String(Math.round(left))}px`;
  cropSelectionBox.style.top = `${String(Math.round(top))}px`;
  cropSelectionBox.style.width = `${String(Math.round(width))}px`;
  cropSelectionBox.style.height = `${String(Math.round(height))}px`;
  cropSelectionBox.classList.toggle('is-dragging', cropInteractionPointerId !== null);
  cropSelectionBox.classList.toggle('is-full-image', isFullImageCrop(normalizedBounds));
  cropSelectionBox.classList.remove('is-hidden');
  updateCropSelectionOverlayPlacement(width, height);
}

/**
 * Syncs crop-mode CSS classes and button states.
 */
function updateCropModeUi() {
  previewContainer?.classList.toggle('crop-mode', cropMode);

  if (cropAutoButton) {
    cropAutoButton.classList.toggle('is-active', cropMode);
    cropAutoButton.setAttribute('aria-pressed', cropMode ? 'true' : 'false');
  }

  if (cropApplyButton) {
    cropApplyButton.classList.toggle('is-hidden', !cropMode);
    cropApplyButton.disabled = !cropMode || !cropDraftBounds;
  }

  cropSensitivityInput?.classList.toggle('is-hidden', !cropMode);

  if (!cropMode) {
    cropSelectionBox?.classList.add('is-hidden');
  } else {
    renderCropSelectionBox();
  }

  updateTransformHistoryButtonsState();
}

/**
 * Clears the active crop drag/resize/draw interaction and releases pointer capture.
 */
function endCropInteraction() {
  const captureElement = cropInteractionCaptureElement;
  if (captureElement && cropInteractionPointerId !== null && captureElement.hasPointerCapture?.(cropInteractionPointerId)) {
    captureElement.releasePointerCapture(cropInteractionPointerId);
  }

  cropInteractionPointerId = null;
  cropInteractionKind = '';
  cropInteractionHandle = '';
  cropInteractionStartBounds = null;
  cropInteractionCaptureElement = null;
  renderCropSelectionBox();
}

/**
 * Enables or disables manual crop mode.
 *
 * @param {boolean} isEnabled Whether crop mode should be active.
 * @param {{ left: number; top: number; width: number; height: number } | null} [initialBounds] Optional initial crop bounds.
 */
function setCropMode(isEnabled, initialBounds = null) {
  if (isEnabled) {
    if (selectionMode) {
      setSelectionMode(false);
    }
    if (pipetteMode) {
      setPipetteMode(false);
    }

    cropMode = true;
    cropDefaultBounds = normalizeCropBounds(initialBounds) || getFullImageCropBounds();
    cropDraftBounds = normalizeCropBounds(cropDraftBounds || cropDefaultBounds);
  } else {
    cropMode = false;
    cropDraftBounds = null;
    cropDefaultBounds = null;
    endCropInteraction();
  }

  updateCropModeUi();
}

/**
 * Resets the current crop draft to the default auto-detected bounds, or to the full image.
 */
function resetCropDraftBounds() {
  if (!cropMode) {
    return;
  }

  cropDraftBounds = normalizeCropBounds(cropDefaultBounds) || getFullImageCropBounds();
  updateCropModeUi();
}

/**
 * Enters crop mode using auto-detected border-trim bounds when available.
 */
function enterCropModeWithDefaultBounds() {
  const defaultBounds = detectAutoCropBounds() || getFullImageCropBounds();
  setCropMode(true, defaultBounds);
}

/**
 * Applies the current crop draft to the preview and optionally to the original file.
 * A draft covering the whole image only leaves crop mode, so the file is not encoded again for nothing.
 */
function applyCropDraftSelection() {
  const normalizedBounds = cropDraftBounds ? normalizeCropBounds(cropDraftBounds) : null;
  if (!normalizedBounds) {
    return;
  }

  setCropMode(false);
  if (isFullImageCrop(normalizedBounds)) {
    return;
  }

  cropPreviewImage(normalizedBounds);
  if (saveEditsToOriginalFile) {
    vscode?.postMessage({ type: 'crop-image', bounds: normalizedBounds });
  }
}

/**
 * Prepares a new crop draft. The current one is kept until the pointer really moves.
 *
 * @param {PointerEvent} event Pointer event that begins the interaction.
 */
function beginCropDrawInteraction(event) {
  if (!previewBody) {
    return;
  }

  const startPoint = getNaturalImagePointFromClient(event.clientX, event.clientY);
  if (!startPoint) {
    return;
  }

  cropInteractionPointerId = event.pointerId;
  cropInteractionKind = 'draw-pending';
  cropInteractionCaptureElement = previewBody;
  cropInteractionStartClientX = event.clientX;
  cropInteractionStartClientY = event.clientY;
  cropInteractionStartNaturalX = startPoint.x;
  cropInteractionStartNaturalY = startPoint.y;
  previewBody.setPointerCapture(event.pointerId);
  renderCropSelectionBox();
  stopEvent(event);
}

/**
 * Starts a crop move or resize interaction on the existing crop box.
 *
 * @param {PointerEvent} event Pointer event that begins the interaction.
 * @param {string} handle Resize handle identifier, or empty string for move.
 */
function beginCropBoxInteraction(event, handle) {
  if (!cropSelectionBox || !cropDraftBounds) {
    return;
  }

  cropInteractionPointerId = event.pointerId;
  cropInteractionKind = handle ? 'resize' : 'move';
  cropInteractionHandle = handle;
  cropInteractionStartBounds = cloneCropBounds(cropDraftBounds);
  cropInteractionStartClientX = event.clientX;
  cropInteractionStartClientY = event.clientY;
  cropInteractionCaptureElement = cropSelectionBox;
  cropSelectionBox.setPointerCapture(event.pointerId);
  renderCropSelectionBox();
  stopEvent(event);
}

/**
 * Updates the crop draft based on the active crop interaction and pointer position.
 *
 * @param {number} clientX Pointer X position in viewport coordinates.
 * @param {number} clientY Pointer Y position in viewport coordinates.
 */
function updateCropInteraction(clientX, clientY) {
  if (!cropMode || cropInteractionPointerId === null) {
    return;
  }

  const fullBounds = getFullImageCropBounds();
  if (!fullBounds) {
    return;
  }

  if (cropInteractionKind === 'draw-pending') {
    const distance = Math.hypot(clientX - cropInteractionStartClientX, clientY - cropInteractionStartClientY);
    if (distance < CROP_DRAW_THRESHOLD_PX) {
      return;
    }

    cropInteractionKind = 'draw';
  }

  if (cropInteractionKind === 'draw') {
    const currentPoint = getNaturalImagePointFromClient(clientX, clientY);
    if (!currentPoint) {
      return;
    }

    const left = Math.min(cropInteractionStartNaturalX, currentPoint.x);
    const top = Math.min(cropInteractionStartNaturalY, currentPoint.y);
    const right = Math.max(cropInteractionStartNaturalX, currentPoint.x);
    const bottom = Math.max(cropInteractionStartNaturalY, currentPoint.y);
    cropDraftBounds = normalizeCropBounds({
      left,
      top,
      width: Math.max(CROP_MIN_SIZE, right - left),
      height: Math.max(CROP_MIN_SIZE, bottom - top)
    });
    renderCropSelectionBox();
    return;
  }

  const startBounds = cropInteractionStartBounds;
  if (!startBounds) {
    return;
  }

  const currentZoom = getDisplayedZoom();
  if (currentZoom <= 0) {
    return;
  }

  const deltaX = (clientX - cropInteractionStartClientX) / currentZoom;
  const deltaY = (clientY - cropInteractionStartClientY) / currentZoom;

  if (cropInteractionKind === 'move') {
    const nextLeft = clamp(Math.round(startBounds.left + deltaX), 0, Math.max(0, fullBounds.width - startBounds.width));
    const nextTop = clamp(Math.round(startBounds.top + deltaY), 0, Math.max(0, fullBounds.height - startBounds.height));
    cropDraftBounds = {
      left: nextLeft,
      top: nextTop,
      width: startBounds.width,
      height: startBounds.height
    };
    renderCropSelectionBox();
    return;
  }

  let nextLeft = startBounds.left;
  let nextTop = startBounds.top;
  let nextRight = startBounds.left + startBounds.width;
  let nextBottom = startBounds.top + startBounds.height;

  if (cropInteractionHandle.includes('w')) {
    nextLeft = clamp(Math.round(startBounds.left + deltaX), 0, nextRight - CROP_MIN_SIZE);
  }
  if (cropInteractionHandle.includes('e')) {
    nextRight = clamp(Math.round(startBounds.left + startBounds.width + deltaX), nextLeft + CROP_MIN_SIZE, fullBounds.width);
  }
  if (cropInteractionHandle.includes('n')) {
    nextTop = clamp(Math.round(startBounds.top + deltaY), 0, nextBottom - CROP_MIN_SIZE);
  }
  if (cropInteractionHandle.includes('s')) {
    nextBottom = clamp(Math.round(startBounds.top + startBounds.height + deltaY), nextTop + CROP_MIN_SIZE, fullBounds.height);
  }

  cropDraftBounds = {
    left: nextLeft,
    top: nextTop,
    width: nextRight - nextLeft,
    height: nextBottom - nextTop
  };
  renderCropSelectionBox();
}
