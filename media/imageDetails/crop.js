/**
 * Crop mode: automatic detection, selection box and handles.
 */

/**
 * Returns the pixels of the displayed image, read once per crop session because this is slow on large images.
 *
 * @returns {ImageData | null} Image pixels, or null when unavailable.
 */
function getCropImageData() {
  if (!cropImageData && image && image.naturalWidth > 0 && image.naturalHeight > 0) {
    refreshPipetteImageBuffer();
    cropImageData = ensurePipetteBufferContext()?.getImageData(0, 0, image.naturalWidth, image.naturalHeight) ?? null;
  }

  return cropImageData;
}

/**
 * Locates the outermost pixel line of one side of a rectangle.
 *
 * @param {{ left: number; top: number; right: number; bottom: number }} rect Rectangle with exclusive right and bottom.
 * @param {'left' | 'top' | 'right' | 'bottom'} side Side to read.
 * @param {number} imageWidth Image width in pixels.
 * @returns {{ offset: number; step: number; length: number }} First byte, bytes between two pixels and pixel count.
 */
function getBorderLine(rect, side, imageWidth) {
  const isRow = side === 'top' || side === 'bottom';
  const x = side === 'right' ? rect.right - 1 : rect.left;
  const y = side === 'bottom' ? rect.bottom - 1 : rect.top;
  return {
    offset: (y * imageWidth + x) * 4,
    step: isRow ? 4 : imageWidth * 4,
    length: isRow ? rect.right - rect.left : rect.bottom - rect.top
  };
}

/**
 * Returns the median color of a pixel line, which ignores isolated marks and compression noise.
 *
 * @param {Uint8ClampedArray} pixelData Image pixels.
 * @param {{ offset: number; step: number; length: number }} line Pixel line.
 * @returns {number[]} RGBA color.
 */
function getMedianLineColor(pixelData, line) {
  const sampleCount = Math.min(line.length, AUTO_CROP_COLOR_SAMPLE_COUNT);
  return [0, 1, 2, 3].map((channel) => {
    const values = Array.from({ length: sampleCount }, (_, index) => (
      pixelData[line.offset + Math.floor((index * line.length) / sampleCount) * line.step + channel]
    ));
    return values.sort((a, b) => a - b)[sampleCount >> 1];
  });
}

/**
 * Returns whether enough pixels of a line match a border color.
 *
 * @param {Uint8ClampedArray} pixelData Image pixels.
 * @param {{ offset: number; step: number; length: number }} line Pixel line.
 * @param {number[]} color RGBA border color.
 * @param {number} [matchRatio] Share of the pixels that must match.
 * @returns {boolean} True when the line matches the color.
 */
function isBorderLine(pixelData, line, color, matchRatio = AUTO_CROP_BORDER_MATCH_RATIO) {
  const [red, green, blue, alpha] = color;
  const tolerance = autoCropColorTolerance;
  let allowedMismatches = Math.floor(line.length * (1 - matchRatio));

  for (let index = 0, offset = line.offset; index < line.length; index += 1, offset += line.step) {
    if (Math.abs(pixelData[offset] - red) > tolerance
      || Math.abs(pixelData[offset + 1] - green) > tolerance
      || Math.abs(pixelData[offset + 2] - blue) > tolerance
      || Math.abs(pixelData[offset + 3] - alpha) > tolerance) {
      allowedMismatches -= 1;
      if (allowedMismatches < 0) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Returns whether the color changes abruptly after a border, unlike a plain wall or sky that fades into the picture.
 *
 * @param {ImageData} imageData Image pixels.
 * @param {{ left: number; top: number; right: number; bottom: number }} rect Rectangle left after trimming the border.
 * @param {'left' | 'top' | 'right' | 'bottom'} side Trimmed side.
 * @param {number[]} color RGBA border color.
 * @returns {boolean} True when the border ends with a sharp edge.
 */
function hasSharpBorderEdge(imageData, rect, side, color) {
  // The first pixels are skipped because compression and resizing blur the edge.
  const depth = side === 'top' || side === 'left' ? AUTO_CROP_EDGE_BLUR_PX : -AUTO_CROP_EDGE_BLUR_PX;
  const line = getBorderLine({ ...rect, [side]: rect[side] + depth }, side, imageData.width);
  return !isBorderLine(imageData.data, line, color, AUTO_CROP_SHARP_EDGE_MATCH_RATIO);
}

/**
 * Detects an auto-crop rectangle by trimming a near-uniform border from each side, whatever the other sides look like.
 * A border that does not surround the image must end with a sharp edge.
 *
 * @returns {{ left: number; top: number; width: number; height: number } | null} Crop bounds, or null when no border is detected.
 */
function detectAutoCropBounds() {
  const imageData = getCropImageData();
  if (!imageData) {
    return null;
  }

  const { data, width: imageWidth, height: imageHeight } = imageData;
  const rect = { left: 0, top: 0, right: imageWidth, bottom: imageHeight };
  // The edge check reads a few pixels further, so smaller images are left alone.
  const hasContent = () => rect.right - rect.left >= AUTO_CROP_MIN_CONTENT_SIZE
    && rect.bottom - rect.top >= AUTO_CROP_MIN_CONTENT_SIZE;
  const cornerLines = [0, imageWidth - 1, (imageHeight - 1) * imageWidth, imageHeight * imageWidth - 1]
    .map((pixelIndex) => ({ offset: pixelIndex * 4, step: 4, length: 1 }));
  // Each side keeps its first border color, so that flat areas of the content are not trimmed in turn.
  const borderColors = {};
  let hasTrimmed = true;

  // Trimming one side can uncover the border of another one when their colors differ.
  while (hasTrimmed) {
    hasTrimmed = false;
    for (const side of ['top', 'bottom', 'left', 'right']) {
      const start = rect[side];
      const color = borderColors[side] ?? getMedianLineColor(data, getBorderLine(rect, side, imageWidth));
      while (hasContent() && isBorderLine(data, getBorderLine(rect, side, imageWidth), color)) {
        rect[side] += side === 'top' || side === 'left' ? 1 : -1;
      }

      if (!hasContent()) {
        // What is left is uniform: there is no content to keep.
        return null;
      }

      if (rect[side] === start) {
        continue;
      }

      const surroundsImage = cornerLines.every((corner) => isBorderLine(data, corner, color));
      if (surroundsImage || hasSharpBorderEdge(imageData, rect, side, color)) {
        borderColors[side] = color;
        hasTrimmed = true;
      } else {
        rect[side] = start;
      }
    }
  }

  if (Object.keys(borderColors).length === 0) {
    return null;
  }

  return { left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top };
}

/**
 * Detects the borders again after a sensitivity change, at most once per displayed frame.
 */
function scheduleCropDetection() {
  if (cropDetectionFrameId !== null) {
    return;
  }

  cropDetectionFrameId = requestAnimationFrame(() => {
    cropDetectionFrameId = null;
    if (!cropMode) {
      return;
    }

    cropDefaultBounds = detectAutoCropBounds() || getFullImageCropBounds();
    resetCropDraftBounds();
  });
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
  const isFullImage = isFullImageCrop(normalizedBounds);
  cropSelectionBox.classList.toggle('is-full-image', isFullImage);
  cropSelectionMessage?.classList.toggle('is-hidden', !isFullImage || !isFullImageCrop(cropDefaultBounds));
  cropSelectionBox.classList.remove('is-hidden');
  cropSelectionGrid?.classList.toggle('is-hidden', Math.min(width, height) < CROP_GRID_MIN_SIZE_PX);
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

  cropRatioSelect?.classList.toggle('is-hidden', !cropMode);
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
    cropRatioBaseBounds = cropDraftBounds || cropDefaultBounds;
    cropDraftBounds = fitCropBoundsToRatio(cropRatioBaseBounds);
  } else {
    cropMode = false;
    cropDraftBounds = null;
    cropDefaultBounds = null;
    cropRatioBaseBounds = null;
    cropImageData = null;
    endCropInteraction();
  }

  updateCropModeUi();
}

/**
 * Resets the current crop draft to the default auto-detected bounds, or to the full image, with the selected ratio.
 */
function resetCropDraftBounds() {
  if (!cropMode) {
    return;
  }

  cropRatioBaseBounds = cropDefaultBounds;
  cropDraftBounds = fitCropBoundsToRatio(cropRatioBaseBounds);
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
  // The capturing element sets the cursor, so the pressed handle keeps its own while dragging.
  cropInteractionCaptureElement = event.target;
  event.target.setPointerCapture(event.pointerId);
  renderCropSelectionBox();
  stopEvent(event);
}

/**
 * Displays bounds set by hand.
 *
 * @param {{ left: number; top: number; width: number; height: number } | null} bounds New crop draft.
 */
function setManualCropBounds(bounds) {
  cropDraftBounds = bounds;
  cropRatioBaseBounds = bounds;
  renderCropSelectionBox();
}

/**
 * Moves crop bounds without resizing them, keeping them inside the image.
 *
 * @param {{ left: number; top: number; width: number; height: number }} bounds Bounds to move.
 * @param {number} deltaX Horizontal movement in image pixels.
 * @param {number} deltaY Vertical movement in image pixels.
 */
function moveCropBounds(bounds, deltaX, deltaY) {
  const fullBounds = getFullImageCropBounds();
  if (!fullBounds) {
    return;
  }

  setManualCropBounds({
    left: clamp(Math.round(bounds.left + deltaX), 0, Math.max(0, fullBounds.width - bounds.width)),
    top: clamp(Math.round(bounds.top + deltaY), 0, Math.max(0, fullBounds.height - bounds.height)),
    width: bounds.width,
    height: bounds.height
  });
}

/**
 * Moves the crop selection with the arrow keys: one image pixel, or more with Shift.
 *
 * @param {KeyboardEvent} event Keyboard event.
 * @returns {boolean} True when the key was handled.
 */
function handleCropArrowKey(event) {
  const direction = CROP_ARROW_DIRECTIONS[event.key];
  if (!cropMode || !direction || event.altKey || event.ctrlKey || event.metaKey) {
    return false;
  }

  event.preventDefault();
  if (cropDraftBounds && cropInteractionPointerId === null) {
    const step = event.shiftKey ? CROP_LARGE_KEY_STEP : 1;
    moveCropBounds(cropDraftBounds, direction[0] * step, direction[1] * step);
  }

  return true;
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

  const ratio = getCropRatio();
  if (cropInteractionKind === 'draw') {
    const currentPoint = getNaturalImagePointFromClient(clientX, clientY);
    if (!currentPoint) {
      return;
    }

    if (ratio) {
      const startPoint = { x: cropInteractionStartNaturalX, y: cropInteractionStartNaturalY };
      setManualCropBounds(drawCropBoundsWithRatio(startPoint, currentPoint, ratio));
      return;
    }

    const left = Math.min(cropInteractionStartNaturalX, currentPoint.x);
    const top = Math.min(cropInteractionStartNaturalY, currentPoint.y);
    const right = Math.max(cropInteractionStartNaturalX, currentPoint.x);
    const bottom = Math.max(cropInteractionStartNaturalY, currentPoint.y);
    setManualCropBounds(normalizeCropBounds({
      left,
      top,
      width: Math.max(CROP_MIN_SIZE, right - left),
      height: Math.max(CROP_MIN_SIZE, bottom - top)
    }));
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
    moveCropBounds(startBounds, deltaX, deltaY);
    return;
  }

  if (ratio) {
    setManualCropBounds(resizeCropBoundsWithRatio(startBounds, cropInteractionHandle, deltaX, deltaY, ratio));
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

  setManualCropBounds({
    left: nextLeft,
    top: nextTop,
    width: nextRight - nextLeft,
    height: nextBottom - nextTop
  });
}
