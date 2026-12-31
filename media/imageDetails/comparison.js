/**
 * Comparison modes: split divider and side by side.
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
 * Returns true when side-by-side compare mode is active and a comparison image is loaded.
 *
 * @returns {boolean} True when side-by-side compare mode is currently active.
 */
function isSideBySideCompareActive() {
  return compareViewMode === 'side-by-side' && hasComparisonImage();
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
  const available = hasComparisonImage();
  const shouldShowControls = available || compareEnabled;
  const sideBySideActive = isSideBySideCompareActive();
  compareControls?.classList.toggle('is-hidden', !shouldShowControls);
  compareControls?.classList.toggle('is-side-by-side', sideBySideActive);

  if (compareToolButton) {
    const splitActive = compareEnabled && !sideBySideActive;
    compareToolButton?.classList.toggle('is-active', splitActive);
    compareToolButton.setAttribute('aria-pressed', splitActive ? 'true' : 'false');
  }

  if (compareSideBySideButton) {
    compareSideBySideButton?.classList.toggle('is-active', sideBySideActive);
    compareSideBySideButton.setAttribute('aria-pressed', sideBySideActive ? 'true' : 'false');
  }

  if (compareOrientationButton) {
    const orientationButtonState = getCompareOrientationButtonState();
    compareOrientationButton.dataset.orientation = compareOrientation;
    compareOrientationButton.setAttribute('aria-label', orientationButtonState.title);
    compareOrientationButton?.classList.toggle('is-active', compareOrientation === 'horizontal');

    const iconElement = compareOrientationButton.querySelector('.icon');
    if (iconElement) {
      iconElement.innerHTML = orientationButtonState.iconSvg;
    }

    compareOrientationButton.disabled = sideBySideActive || !available;
  }

  if (compareSlider) {
    compareSlider.disabled = sideBySideActive || !available;
  }

  updateCompareDiffNavigationUi();
}

/**
 * Positions the compare overlay image and divider according to the current split percentage
 * and orientation, or switches to side-by-side layout when that mode is active.
 */
function applyCompareSplit() {
  if (!compareImage || !compareDivider || !previewBody || !image || !hasComparisonImage()) {
    previewBody?.classList.remove('side-by-side-mode');
    clearCompareDifferenceOverlay(false);
    return;
  }

  const sideBySideActive = isSideBySideCompareActive();
  previewBody?.classList.toggle('side-by-side-mode', sideBySideActive);

  if (sideBySideActive) {
    compareImage?.classList.remove('is-hidden');
    compareDivider?.classList.add('is-hidden');
    compareDivider.classList.remove('is-horizontal');
    compareImage.style.clipPath = 'none';
    compareImage.style.left = '';
    compareImage.style.top = '';

    // Keep both previews at the exact same rendered size in side-by-side mode.
    const renderedWidth = image.clientWidth;
    const renderedHeight = image.clientHeight;
    if (renderedWidth > 0 && renderedHeight > 0) {
      compareImage.style.width = `${String(renderedWidth)}px`;
      compareImage.style.height = `${String(renderedHeight)}px`;
    } else {
      compareImage.style.width = '';
      compareImage.style.height = '';
    }

    renderCompareDifferenceOverlay();
    return;
  }

  clearCompareDifferenceOverlay(false);

  if (!compareEnabled) {
    compareImage.classList.add('is-hidden');
    compareDivider.classList.add('is-hidden');
    return;
  }

  compareImage.classList.remove('is-hidden');
  compareDivider.classList.remove('is-hidden');
  compareDivider.classList.toggle('is-horizontal', compareOrientation === 'horizontal');

  const renderedWidth = image.clientWidth;
  const renderedHeight = image.clientHeight;
  if (renderedWidth <= 0 || renderedHeight <= 0) {
    return;
  }

  compareImage.style.left = `${String(image.offsetLeft)}px`;
  compareImage.style.top = `${String(image.offsetTop)}px`;
  compareImage.style.width = `${String(renderedWidth)}px`;
  compareImage.style.height = `${String(renderedHeight)}px`;

  const clampedSplit = clamp(compareSplitPercent, 0, 100);
  const dividerHitSize = 8;
  const halfDividerHitSize = dividerHitSize / 2;
  const splitX = image.offsetLeft + (renderedWidth * clampedSplit) / 100;
  const splitY = image.offsetTop + (renderedHeight * clampedSplit) / 100;

  if (compareOrientation === 'vertical') {
    compareImage.style.clipPath = `inset(0 ${String(100 - clampedSplit)}% 0 0)`;
    compareDivider.style.left = `${String(splitX - halfDividerHitSize)}px`;
    compareDivider.style.top = `${String(image.offsetTop)}px`;
    compareDivider.style.height = `${String(renderedHeight)}px`;
    compareDivider.style.width = `${String(dividerHitSize)}px`;
  } else {
    compareImage.style.clipPath = `inset(0 0 ${String(100 - clampedSplit)}% 0)`;
    compareDivider.style.top = `${String(splitY - halfDividerHitSize)}px`;
    compareDivider.style.left = `${String(image.offsetLeft)}px`;
    compareDivider.style.width = `${String(renderedWidth)}px`;
    compareDivider.style.height = `${String(dividerHitSize)}px`;
  }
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
  if (!image || !compareEnabled || !hasComparisonImage()) {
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
 * Enables or disables the split-compare mode.
 *
 * @param {boolean} isEnabled Whether split-compare should be active.
 */
function setCompareEnabled(isEnabled) {
  if (!hasComparisonImage()) {
    compareEnabled = false;
    compareViewMode = 'split';
    updateCompareControlsUi();
    applyCompareSplit();
    return;
  }

  if (isEnabled) {
    compareViewMode = 'split';
  }

  compareEnabled = isEnabled;
  updateCompareControlsUi();
  applyCompareSplit();
}

/**
 * Switches the compare view mode between 'split' and 'side-by-side'.
 *
 * @param {'split'|'side-by-side'} nextMode The desired view mode.
 */
function setCompareViewMode(nextMode) {
  compareViewMode = nextMode === 'side-by-side' ? 'side-by-side' : 'split';

  if (!hasComparisonImage()) {
    compareEnabled = false;
  } else if (compareViewMode === 'side-by-side') {
    compareEnabled = false;
    endCompareDividerDrag();
    clearPendingCompareDividerSplitUpdate();
  } else {
    compareEnabled = true;
  }

  updateCompareControlsUi();
  applyCompareSplit();

  if (isSideBySideCompareActive()) {
    scheduleCompareDifferenceAnalysis();
  } else {
    clearCompareDifferenceOverlay(false);
  }
}

/**
 * Loads a new comparison image source and activates compare mode.
 *
 * @param {string} source URI of the comparison image.
 * @param {string} [label] Human-readable label shown in the UI.
 */
function setComparisonImage(source, label) {
  if (!compareImage || !compareImageLabel) {
    return;
  }

  originalCompareImageSource = source;
  // Set a synchronous source first so comparison UI can become visible immediately.
  compareImage.setAttribute('src', source);
  void applyImageTransformToPreview();
  compareImageLabel.textContent = label || 'Comparison image';

  const shouldEnableSideBySide = enableSideBySideOnNextComparePick || compareViewMode === 'side-by-side';
  enableSideBySideOnNextComparePick = false;

  if (shouldEnableSideBySide) {
    setCompareViewMode('side-by-side');
    return;
  }

  setCompareEnabled(true);
}

/**
 * Removes the comparison image and resets all compare state to defaults.
 */
function clearComparisonImage() {
  if (!compareImage || !compareImageLabel) {
    return;
  }

  originalCompareImageSource = '';
  compareImage.removeAttribute('src');
  compareImage.style.clipPath = '';
  compareImage.classList.add('is-hidden');
  compareDivider?.classList.add('is-hidden');
  previewBody?.classList.remove('side-by-side-mode');
  endCompareDividerDrag();
  compareImageLabel.textContent = 'No comparison image';
  compareEnabled = false;
  compareViewMode = 'split';
  enableSideBySideOnNextComparePick = false;
  clearPendingCompareDividerSplitUpdate();
  updateCompareControlsUi();
  clearCompareDifferenceOverlay(true);
}
