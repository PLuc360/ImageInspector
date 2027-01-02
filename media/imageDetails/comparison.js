/**
 * Comparison modes: split divider, side by side and difference.
 *
 * In every mode the main image comes first: on the left, or on top of a horizontal split.
 */

/**
 * Returns true when a comparison image is currently loaded.
 *
 * @returns {boolean} True when a comparison image source is available.
 */
function hasComparisonImage() {
  return Boolean(compareImage?.getAttribute('src'));
}

/**
 * Returns true when a comparison image is displayed in the given mode.
 *
 * @param {'split' | 'side-by-side' | 'difference'} mode Comparison mode.
 * @returns {boolean} True when this mode is active.
 */
function isCompareModeActive(mode) {
  return compareViewMode === mode && hasComparisonImage();
}

/**
 * Returns true when side-by-side compare mode is active and a comparison image is loaded.
 *
 * @returns {boolean} True when side-by-side compare mode is currently active.
 */
function isSideBySideCompareActive() {
  return isCompareModeActive('side-by-side');
}

/** Space between the two images in side-by-side mode. */
const SIDE_BY_SIDE_GAP_PX = 14;

/** Largest height difference, relative to the image, still considered as a rounding of the same proportions. */
const SAME_PROPORTIONS_TOLERANCE = 0.005;

/** Space around the image names. */
const COMPARE_CAPTION_MARGIN_PX = 6;

/** Brightness a difference just above the detection threshold gets in difference mode, out of 255. */
const DIFFERENCE_VISIBLE_LEVEL = 64;

/**
 * Returns the visible area of the main image: the left half in side-by-side mode, else the whole preview.
 *
 * @returns {{ left: number, top: number, right: number, bottom: number, width: number, height: number }}
 *   Rectangle in viewport coordinates, without scrollbars.
 */
function getMainPaneRect() {
  const { left, top } = preview.getBoundingClientRect();
  const width = isSideBySideCompareActive()
    ? Math.max(1, Math.floor((preview.clientWidth - SIDE_BY_SIDE_GAP_PX) / 2))
    : preview.clientWidth;
  const height = preview.clientHeight;
  return { left, top, right: left + width, bottom: top + height, width, height };
}

/**
 * Returns both images in display order, exchanged while the other image is shown.
 *
 * @returns {HTMLImageElement[]} Image on the left or on top, then the other one.
 */
function getOrderedCompareImages() {
  return isOtherImageShown ? [compareImage, image] : [image, compareImage];
}

/**
 * Returns the part of the screen where each image is visible.
 *
 * @returns {Array<{ image: HTMLImageElement; left: number; top: number; right: number; bottom: number }>}
 *   One area per visible image, in viewport coordinates.
 */
function getImageAreas() {
  const { left, top, right, bottom, width } = getMainPaneRect();
  if (!hasComparisonImage() || compareViewMode === 'difference') {
    return [{ image, left, top, right, bottom }];
  }

  const [firstImage, secondImage] = getOrderedCompareImages();
  if (compareViewMode === 'side-by-side') {
    const offset = width + SIDE_BY_SIDE_GAP_PX;
    return [
      { image: firstImage, left, top, right, bottom },
      { image: secondImage, left: left + offset, top, right: right + offset, bottom }
    ];
  }

  const imageRect = image.getBoundingClientRect();
  if (compareOrientation === 'vertical') {
    const splitX = imageRect.left + (imageRect.width * compareSplitPercent) / 100;
    return [
      { image: firstImage, left, top, right: Math.min(right, splitX), bottom },
      { image: secondImage, left: Math.max(left, splitX), top, right, bottom }
    ];
  }

  const splitY = imageRect.top + (imageRect.height * compareSplitPercent) / 100;
  return [
    { image: firstImage, left, top, right, bottom: Math.min(bottom, splitY) },
    { image: secondImage, left, top: Math.max(top, splitY), right, bottom }
  ];
}

/**
 * Indicates whether both images can be superimposed, whatever their sizes.
 *
 * Resizing rounds both dimensions, so proportions are seldom strictly equal.
 *
 * @returns {boolean} True when the images have the same proportions, or are not loaded yet.
 */
function haveSameProportions() {
  const { naturalWidth: width, naturalHeight: height } = image;
  const { naturalWidth: compareWidth, naturalHeight: compareHeight } = compareImage;
  if (width <= 0 || height <= 0 || compareWidth <= 0 || compareHeight <= 0) {
    return true;
  }

  const scale = Math.max(compareWidth, compareHeight) / Math.max(width, height);
  const tolerance = 1 + SAME_PROPORTIONS_TOLERANCE * Math.max(compareWidth, compareHeight);
  return Math.abs(width * scale - compareWidth) <= tolerance && Math.abs(height * scale - compareHeight) <= tolerance;
}

/**
 * Gives each image its half of the preview.
 *
 * Both images share one scroll area, wide enough to scroll one image across one half. They are
 * placed one half apart, so they always show the same region.
 */
function layoutSideBySideImages() {
  const { width: imageWidth, height: imageHeight } = image.getBoundingClientRect();
  if (imageWidth <= 0 || imageHeight <= 0) {
    return;
  }

  compareImage.style.width = `${String(imageWidth)}px`;
  compareImage.style.height = `${String(imageHeight)}px`;
  const [leftImage, rightImage] = getOrderedCompareImages();

  // Scrollbars appearing after the first pass reduce the available size.
  for (let pass = 0; pass < 2; pass += 1) {
    const pane = getMainPaneRect();
    const left = Math.max(0, (pane.width - imageWidth) / 2);
    const top = Math.max(0, (pane.height - imageHeight) / 2);
    previewBody.style.width = `${String(Math.max(imageWidth, pane.width) + pane.width + SIDE_BY_SIDE_GAP_PX)}px`;
    previewBody.style.height = `${String(Math.max(imageHeight, pane.height))}px`;
    leftImage.style.left = `${String(left)}px`;
    rightImage.style.left = `${String(left + pane.width + SIDE_BY_SIDE_GAP_PX)}px`;
    image.style.top = `${String(top)}px`;
    compareImage.style.top = `${String(top)}px`;
  }

  clipSideBySideImages();
}

/**
 * Hides the part of each image that overflows into the other half, for the current scroll position.
 */
function clipSideBySideImages() {
  const pane = getMainPaneRect();
  const [leftImage, rightImage] = getOrderedCompareImages();
  const leftRect = leftImage.getBoundingClientRect();
  leftImage.style.clipPath = `inset(0 ${String(Math.max(0, leftRect.right - pane.right))}px 0 0)`;
  rightImage.style.clipPath = `inset(0 0 0 ${String(Math.max(0, pane.left - leftRect.left))}px)`;
}

/**
 * Places the comparison image, the divider and the difference amplifier exactly over the main image.
 */
function layoutSuperimposedImages() {
  const { width, height } = image.getBoundingClientRect();
  if (width <= 0 || height <= 0) {
    return;
  }

  // Their previous position may overflow the view, and the scrollbars would move the main image.
  for (const element of [compareImage, compareAmplifier, compareDivider]) {
    element.style.left = '0px';
    element.style.top = '0px';
    element.style.width = `${String(width)}px`;
    element.style.height = `${String(height)}px`;
  }

  // Unlike offsetLeft and offsetTop, these positions are not rounded to whole pixels.
  const imageRect = image.getBoundingClientRect();
  const bodyRect = previewBody.getBoundingClientRect();
  const left = imageRect.left - bodyRect.left;
  const top = imageRect.top - bodyRect.top;
  for (const element of [compareImage, compareAmplifier]) {
    element.style.left = `${String(left)}px`;
    element.style.top = `${String(top)}px`;
  }

  if (compareViewMode === 'difference') {
    image.style.clipPath = '';
    compareImage.style.clipPath = '';
    compareAmplifier.style.backdropFilter = `brightness(${String(DIFFERENCE_VISIBLE_LEVEL / getDifferenceThreshold())})`;
    return;
  }

  const [firstImage, secondImage] = getOrderedCompareImages();
  const dividerHitSize = 8;
  if (compareOrientation === 'vertical') {
    firstImage.style.clipPath = `inset(0 ${String(100 - compareSplitPercent)}% 0 0)`;
    secondImage.style.clipPath = `inset(0 0 0 ${String(compareSplitPercent)}%)`;
    compareDivider.style.left = `${String(left + (width * compareSplitPercent) / 100 - dividerHitSize / 2)}px`;
    compareDivider.style.top = `${String(top)}px`;
    compareDivider.style.width = `${String(dividerHitSize)}px`;
    compareDivider.style.height = `${String(height)}px`;
  } else {
    firstImage.style.clipPath = `inset(0 0 ${String(100 - compareSplitPercent)}% 0)`;
    secondImage.style.clipPath = `inset(${String(compareSplitPercent)}% 0 0 0)`;
    compareDivider.style.left = `${String(left)}px`;
    compareDivider.style.top = `${String(top + (height * compareSplitPercent) / 100 - dividerHitSize / 2)}px`;
    compareDivider.style.width = `${String(width)}px`;
    compareDivider.style.height = `${String(dividerHitSize)}px`;
  }
}

/**
 * Writes the name, dimensions and file size of an image in its caption.
 *
 * @param {HTMLElement} caption Caption element.
 * @param {HTMLImageElement} captionImage Described image.
 */
function fillCompareCaption(caption, captionImage) {
  const isMainImage = captionImage === image;
  const dimensions = captionImage.naturalWidth > 0
    ? `${String(captionImage.naturalWidth)} × ${String(captionImage.naturalHeight)}`
    : '';
  const sizeText = isMainImage ? layoutElement?.dataset.fileSize : compareImageInfo.sizeText;
  const [nameElement, detailsElement] = caption.children;
  nameElement.textContent = isMainImage ? image.alt : compareImageInfo.label;
  detailsElement.textContent = [dimensions, sizeText].filter(Boolean).join(' · ');
}

/**
 * Shows the name of each image above it, or inside its visible part when there is no room above.
 */
function updateCompareCaptions() {
  const isVisible = hasComparisonImage();
  // Only the main image remains while a difference is explained.
  const isSecondVisible = isVisible && !(isOtherImageShown && compareViewMode === 'difference');
  compareCaptionFirst?.classList.toggle('is-hidden', !isVisible);
  compareCaptionSecond?.classList.toggle('is-hidden', !isSecondVisible);
  if (!isVisible || !previewContainer) {
    return;
  }

  const captions = [compareCaptionFirst, compareCaptionSecond];
  const captionImages = isSecondVisible ? getOrderedCompareImages() : [image];
  captionImages.forEach((captionImage, index) => fillCompareCaption(captions[index], captionImage));

  const origin = previewContainer.getBoundingClientRect();
  const pane = getMainPaneRect();
  const controlsBottom = compareControls.getBoundingClientRect().bottom;
  const isStacked = compareViewMode === 'split' && compareOrientation === 'horizontal';
  const isSideBySide = compareViewMode === 'side-by-side';
  const firstRect = (isSideBySide ? captionImages[0] : image).getBoundingClientRect();
  const visibleLeft = Math.max(pane.left, firstRect.left);
  const visibleRight = Math.min(pane.right, firstRect.right);
  const visibleBottom = Math.min(pane.bottom, firstRect.bottom);
  const center = (visibleLeft + visibleRight) / 2;

  captionImages.forEach((captionImage, index) => {
    const caption = captions[index];
    const isBelow = isStacked && index === 1;
    // Around the middle of the image, each name is on the side of its image.
    const alignment = isSideBySide || isStacked || captionImages.length === 1 ? -50 : index === 0 ? -100 : 0;
    const gap = alignment === -50 ? 0 : alignment === 0 ? COMPARE_CAPTION_MARGIN_PX : -COMPARE_CAPTION_MARGIN_PX;
    const availableWidth = alignment === -50 ? pane.width : pane.width / 2;
    caption.style.maxWidth = `${String(Math.max(0, availableWidth - COMPARE_CAPTION_MARGIN_PX * 2))}px`;
    const { height } = caption.getBoundingClientRect();
    const topAbove = firstRect.top - height - COMPARE_CAPTION_MARGIN_PX;
    const topInside = controlsBottom + COMPARE_CAPTION_MARGIN_PX;
    const top = isBelow
      ? Math.min(visibleBottom + COMPARE_CAPTION_MARGIN_PX, pane.bottom - height - COMPARE_CAPTION_MARGIN_PX)
      : Math.max(topAbove, topInside);
    const left = center + gap + (isSideBySide && index === 1 ? pane.width + SIDE_BY_SIDE_GAP_PX : 0);
    caption.style.left = `${String(left - origin.left)}px`;
    caption.style.top = `${String(top - origin.top)}px`;
    caption.style.transform = `translateX(${String(alignment)}%)`;
  });
}

/**
 * Keeps the comparison aligned with the view after it was scrolled.
 */
function updateCompareAfterScroll() {
  if (!hasComparisonImage()) {
    return;
  }

  if (isSideBySideCompareActive()) {
    clipSideBySideImages();
  }
  renderCompareDifferenceOverlay();
  updateCompareCaptions();
}

/**
 * Exchanges the displayed images in place while a key is held, so changes blink where they are.
 *
 * In difference mode, the main image replaces the difference.
 *
 * @param {boolean} isShown Whether the images are exchanged.
 */
function setOtherImageShown(isShown) {
  const nextState = isShown && hasComparisonImage();
  if (nextState === isOtherImageShown) {
    return;
  }

  isOtherImageShown = nextState;
  applyCompareSplit();
  requestPipetteLoupeUpdate();
}

/**
 * Returns the icon SVG and tooltip title for the compare orientation toggle button.
 *
 * @returns {{ iconSvg: string, title: string }}
 */
function getCompareOrientationButtonState() {
  if (compareOrientation === 'vertical') {
    return {
      iconSvg: COMPARE_ORIENTATION_VERTICAL_ICON_SVG,
      title: 'Switch to horizontal split'
    };
  }

  return {
    iconSvg: COMPARE_ORIENTATION_HORIZONTAL_ICON_SVG,
    title: 'Switch to vertical split'
  };
}

/**
 * Syncs the visibility, active state and disabled state of all compare toolbar controls
 * to match the current compare mode.
 */
function updateCompareControlsUi() {
  compareControls?.classList.toggle('is-hidden', !hasComparisonImage());
  if (compareControls) {
    compareControls.dataset.mode = compareViewMode;
  }

  for (const [mode, button] of Object.entries(compareModeButtons)) {
    const isActive = isCompareModeActive(mode);
    button?.classList.toggle('is-active', isActive);
    button?.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  }

  if (compareOrientationButton) {
    const orientationButtonState = getCompareOrientationButtonState();
    compareOrientationButton.dataset.orientation = compareOrientation;
    compareOrientationButton.setAttribute('aria-label', orientationButtonState.title);
    compareOrientationButton.setAttribute('title', orientationButtonState.title);
    compareOrientationButton.classList.toggle('is-active', compareOrientation === 'horizontal');

    const iconElement = compareOrientationButton.querySelector('.icon');
    if (iconElement) {
      iconElement.innerHTML = orientationButtonState.iconSvg;
    }
  }

  updateCompareDiffNavigationUi();
}

/**
 * Positions both images, the divider, the image names and the difference frames for the current
 * mode, zoom and split.
 */
function applyCompareSplit() {
  if (!compareImage || !compareDivider || !compareAmplifier || !previewBody || !image) {
    return;
  }

  const isDifferenceShown = isCompareModeActive('difference') && !isOtherImageShown;
  previewBody.classList.toggle('side-by-side-mode', isSideBySideCompareActive());
  previewBody.classList.toggle('difference-mode', isDifferenceShown);
  previewBody.classList.toggle('is-resampled', isDifferenceShown && compareImage.naturalWidth !== image.naturalWidth);
  compareImage.classList.toggle('is-hidden', !hasComparisonImage() || (compareViewMode === 'difference' && isOtherImageShown));
  compareAmplifier.classList.toggle('is-hidden', !isDifferenceShown);
  compareDivider.classList.toggle('is-hidden', !isCompareModeActive('split'));
  compareDivider.classList.toggle('is-horizontal', compareOrientation === 'horizontal');

  if (!hasComparisonImage()) {
    image.style.clipPath = '';
  } else {
    compareImage.style.objectFit = haveSameProportions() ? 'fill' : 'contain';
    if (isSideBySideCompareActive()) {
      layoutSideBySideImages();
    } else {
      layoutSuperimposedImages();
    }
  }

  renderCompareDifferenceOverlay();
  updateCompareCaptions();
}

/**
 * Writes the current compareSplitPercent value to the slider input element.
 */
function syncCompareSliderToSplitPercent() {
  if (!compareSlider) {
    return;
  }

  compareSlider.value = String(Math.round(clamp(compareSplitPercent, 0, 100)));
}

/**
 * Recalculates the split percentage from a pointer client position and redraws the split.
 *
 * @param {number} clientX Pointer X position in viewport coordinates.
 * @param {number} clientY Pointer Y position in viewport coordinates.
 */
function updateCompareSplitFromClientPosition(clientX, clientY) {
  if (!image || !isCompareModeActive('split')) {
    return;
  }

  const imageRect = image.getBoundingClientRect();
  if (imageRect.width <= 0 || imageRect.height <= 0) {
    return;
  }

  let nextSplitPercent = compareSplitPercent;
  if (compareOrientation === 'vertical') {
    nextSplitPercent = ((clientX - imageRect.left) / imageRect.width) * 100;
  } else {
    nextSplitPercent = ((clientY - imageRect.top) / imageRect.height) * 100;
  }

  compareSplitPercent = clamp(nextSplitPercent, 0, 100);
  syncCompareSliderToSplitPercent();
  applyCompareSplit();
}

/**
 * Schedules a rAF-throttled update of the compare split position during divider drag.
 *
 * @param {number} clientX Pointer X position in viewport coordinates.
 * @param {number} clientY Pointer Y position in viewport coordinates.
 */
function scheduleCompareDividerSplitUpdate(clientX, clientY) {
  pendingCompareDragClientX = clientX;
  pendingCompareDragClientY = clientY;

  if (compareDividerDragFrameId !== null) {
    return;
  }

  compareDividerDragFrameId = requestAnimationFrame(() => {
    compareDividerDragFrameId = null;

    if (pendingCompareDragClientX === null || pendingCompareDragClientY === null) {
      return;
    }

    updateCompareSplitFromClientPosition(pendingCompareDragClientX, pendingCompareDragClientY);
    pendingCompareDragClientX = null;
    pendingCompareDragClientY = null;
  });
}

/**
 * Cancels any pending rAF compare-divider drag update.
 */
function clearPendingCompareDividerSplitUpdate() {
  if (compareDividerDragFrameId !== null) {
    cancelAnimationFrame(compareDividerDragFrameId);
    compareDividerDragFrameId = null;
  }

  pendingCompareDragClientX = null;
  pendingCompareDragClientY = null;
}

/**
 * Ends an in-progress compare divider drag, releasing pointer capture.
 *
 * @param {number} [pointerId] The pointer ID to release; if omitted, forces end regardless of ID.
 */
function endCompareDividerDrag(pointerId) {
  if (!isDraggingCompareDivider) {
    return;
  }

  if (compareDividerPointerId !== null && compareDivider?.hasPointerCapture(compareDividerPointerId)) {
    compareDivider.releasePointerCapture(compareDividerPointerId);
  }

  if (pointerId !== undefined && compareDividerPointerId !== pointerId) {
    return;
  }

  isDraggingCompareDivider = false;
  compareDividerPointerId = null;
  clearPendingCompareDividerSplitUpdate();
}

/**
 * Switches the comparison mode.
 *
 * @param {'split' | 'side-by-side' | 'difference'} nextMode The desired view mode.
 */
function setCompareViewMode(nextMode) {
  compareViewMode = nextMode;
  endCompareDividerDrag();
  updateCompareControlsUi();
  // The size of a fitted image depends on the mode.
  updateView();

  if (isDifferenceAnalysisActive()) {
    scheduleCompareDifferenceAnalysis();
  }
}

/**
 * Tells the extension how the comparison is displayed, so that it is restored when the page is rendered again.
 */
function saveCompareView() {
  vscode?.postMessage({ type: 'set-compare-view', mode: compareViewMode, orientation: compareOrientation });
}

/**
 * Loads a comparison image and displays it.
 *
 * @param {{ source: string; label: string; sizeText?: string; mode?: string; orientation?: string }} comparison
 *   Comparison image. The current mode and orientation are kept when they are not given.
 */
function setComparisonImage({ source, label, sizeText = '', mode, orientation }) {
  if (!compareImage) {
    return;
  }

  originalCompareImageSource = source;
  compareImageInfo = { label, sizeText };
  if (orientation === 'vertical' || orientation === 'horizontal') {
    compareOrientation = orientation;
  }
  clearCompareDifferences();
  // Set a synchronous source first so comparison UI can become visible immediately.
  compareImage.setAttribute('src', source);
  if (imageTransformOperations.length > 0) {
    void applyImageTransformToPreview();
  }

  setCompareViewMode(Object.hasOwn(compareModeButtons, mode ?? '') ? mode : compareViewMode);
  if (image.complete) {
    // The main image may no longer fit in the space it is given.
    scheduleInitialViewModeDecision();
  }
}

/**
 * Removes the comparison image and resets all compare state to defaults.
 */
function clearComparisonImage() {
  if (!compareImage) {
    return;
  }

  originalCompareImageSource = '';
  compareImage.removeAttribute('src');
  isOtherImageShown = false;
  compareViewMode = 'split';
  endCompareDividerDrag();
  clearCompareDifferences();
  updateCompareControlsUi();
  updateView();
}
