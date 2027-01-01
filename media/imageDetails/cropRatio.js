/**
 * Aspect ratio of the crop selection.
 */

/**
 * Returns the width/height ratio imposed on the crop selection.
 *
 * @returns {number | null} Selected ratio, or null when the selection is free.
 */
function getCropRatio() {
  const value = cropRatioSelect?.value ?? 'free';
  if (value === 'original') {
    return image && image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : null;
  }

  const [width, height] = value.split(':').map(Number);
  return width > 0 && height > 0 ? width / height : null;
}

/**
 * Returns the whole-pixel size closest to a ratio. The longest side is rounded first, to stay as precise as possible.
 *
 * @param {number} width Wanted width.
 * @param {number} ratio Width/height ratio.
 * @returns {{ width: number; height: number }} Size in pixels.
 */
function getRatioSize(width, ratio) {
  if (ratio >= 1) {
    const roundedWidth = Math.round(width);
    return { width: roundedWidth, height: Math.round(roundedWidth / ratio) };
  }

  const height = Math.round(width / ratio);
  return { width: Math.round(height * ratio), height };
}

/**
 * Fits the largest centered selection with the selected ratio inside crop bounds.
 *
 * @param {{ left: number; top: number; width: number; height: number } | null} bounds Available bounds.
 * @returns {{ left: number; top: number; width: number; height: number } | null} Normalized bounds, unchanged when the selection is free.
 */
function fitCropBoundsToRatio(bounds) {
  const available = normalizeCropBounds(bounds);
  const ratio = getCropRatio();
  if (!available || !ratio) {
    return available;
  }

  const size = getRatioSize(Math.min(available.width, available.height * ratio), ratio);
  return normalizeCropBounds({
    left: available.left + Math.floor((available.width - size.width) / 2),
    top: available.top + Math.floor((available.height - size.height) / 2),
    ...size
  });
}

/**
 * Builds a selection with an imposed ratio from a fixed point of the image.
 *
 * The selection grows from the fixed point in the given directions. A null direction centers it on the point,
 * then shifts it when it would leave the image.
 *
 * @param {{ x: number; y: number }} anchor Fixed point in image pixels.
 * @param {{ x: number; y: number }} direction Growth direction on each axis: -1, 0 or 1.
 * @param {number} wantedWidth Width wanted before the limits are applied.
 * @param {number} ratio Width/height ratio.
 * @returns {{ left: number; top: number; width: number; height: number } | null} Normalized bounds.
 */
function growCropBoundsFromAnchor(anchor, direction, wantedWidth, ratio) {
  const fullBounds = getFullImageCropBounds();
  if (!fullBounds) {
    return null;
  }

  const getAvailableLength = (position, axisDirection, length) => {
    if (axisDirection === 0) {
      return length;
    }

    return axisDirection > 0 ? length - position : position;
  };
  const availableWidth = getAvailableLength(anchor.x, direction.x, fullBounds.width);
  const availableHeight = getAvailableLength(anchor.y, direction.y, fullBounds.height);
  const minWidth = CROP_MIN_SIZE * Math.max(1, ratio);
  const width = Math.max(minWidth, Math.min(wantedWidth, availableWidth, availableHeight * ratio));
  const size = getRatioSize(Math.min(width, fullBounds.width, fullBounds.height * ratio), ratio);
  const getStart = (position, axisDirection, length, fullLength) => (
    clamp(Math.round(position - (length * (1 - axisDirection)) / 2), 0, Math.max(0, fullLength - length))
  );

  return normalizeCropBounds({
    left: getStart(anchor.x, direction.x, size.width, fullBounds.width),
    top: getStart(anchor.y, direction.y, size.height, fullBounds.height),
    ...size
  });
}

/**
 * Resizes crop bounds from a handle while keeping an imposed ratio.
 *
 * @param {{ left: number; top: number; width: number; height: number }} bounds Bounds when the drag started.
 * @param {string} handle Handle identifier, made of the letters n, e, s and w.
 * @param {number} deltaX Horizontal pointer movement in image pixels.
 * @param {number} deltaY Vertical pointer movement in image pixels.
 * @param {number} ratio Width/height ratio.
 * @returns {{ left: number; top: number; width: number; height: number } | null} Normalized bounds.
 */
function resizeCropBoundsWithRatio(bounds, handle, deltaX, deltaY, ratio) {
  const direction = {
    x: Number(handle.includes('e')) - Number(handle.includes('w')),
    y: Number(handle.includes('s')) - Number(handle.includes('n'))
  };
  // The point opposite to the handle does not move.
  const anchor = {
    x: bounds.left + (bounds.width * (1 - direction.x)) / 2,
    y: bounds.top + (bounds.height * (1 - direction.y)) / 2
  };
  const width = bounds.width + direction.x * deltaX;
  const height = bounds.height + direction.y * deltaY;
  let wantedWidth = width;
  if (direction.x === 0) {
    wantedWidth = height * ratio;
  } else if (direction.y !== 0) {
    // From a corner, the closest point to the pointer on the diagonal follows both axes.
    wantedWidth = (ratio * (width * ratio + height)) / (ratio * ratio + 1);
  }

  return growCropBoundsFromAnchor(anchor, direction, wantedWidth, ratio);
}

/**
 * Draws crop bounds between two points while keeping an imposed ratio.
 *
 * @param {{ x: number; y: number }} start Point where the drag started, in image pixels.
 * @param {{ x: number; y: number }} end Current point, in image pixels.
 * @param {number} ratio Width/height ratio.
 * @returns {{ left: number; top: number; width: number; height: number } | null} Normalized bounds.
 */
function drawCropBoundsWithRatio(start, end, ratio) {
  return growCropBoundsFromAnchor(
    { x: Math.round(start.x), y: Math.round(start.y) },
    { x: end.x < start.x ? -1 : 1, y: end.y < start.y ? -1 : 1 },
    Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y) * ratio),
    ratio
  );
}

/**
 * Applies the chosen ratio to the selection and remembers it for the next images.
 */
function handleCropRatioChange() {
  try {
    localStorage.setItem(CROP_RATIO_STORAGE_KEY, cropRatioSelect.value);
  } catch {
    // Ignore storage errors.
  }

  // Enter must apply the crop again, instead of acting on the list.
  cropRatioSelect.blur();
  if (cropMode) {
    cropDraftBounds = fitCropBoundsToRatio(cropRatioBaseBounds);
    updateCropModeUi();
  }
}

/**
 * Selects the ratio used for the previous crop.
 */
function initializeCropRatio() {
  if (!cropRatioSelect) {
    return;
  }

  try {
    cropRatioSelect.value = localStorage.getItem(CROP_RATIO_STORAGE_KEY) ?? 'free';
  } catch {
    // Ignore storage errors and keep default value.
  }

  if (cropRatioSelect.selectedIndex < 0) {
    cropRatioSelect.value = 'free';
  }
}

cropRatioSelect?.addEventListener('change', handleCropRatioChange);
