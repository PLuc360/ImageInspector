/**
 * Zoom, fit mode, pan and zoom to selection.
 */

/**
 * Syncs the selection-mode CSS classes and aria attributes to match the current state.
 */
function updateSelectionModeUi() {
  if (!preview || !zoomSelectButton) {
    return;
  }

  previewContainer?.classList.toggle('selection-mode', selectionMode);
  zoomSelectButton?.classList.toggle('is-active', selectionMode);
  zoomSelectButton.setAttribute('aria-pressed', selectionMode ? 'true' : 'false');
}

/**
 * Enables or disables the area-zoom selection mode.
 *
 * @param {boolean} isEnabled Whether selection mode should be active.
 */
function setSelectionMode(isEnabled) {
  if (isEnabled && cropMode) {
    setCropMode(false);
  }

  selectionMode = isEnabled;

  if (!selectionMode) {
    hideSelectionBox();
  }

  updateSelectionModeUi();
}

/**
 * Hides the zoom selection box overlay.
 */
function hideSelectionBox() {
  if (!zoomSelectionBox) {
    return;
  }

  zoomSelectionBox.style.display = 'none';
}

/**
 * Draws and positions the zoom selection rubber-band box based on start and current pointer positions.
 *
 * @param {number} startClientX Selection start X in viewport coordinates.
 * @param {number} startClientY Selection start Y in viewport coordinates.
 * @param {number} currentClientX Current pointer X in viewport coordinates.
 * @param {number} currentClientY Current pointer Y in viewport coordinates.
 */
function drawSelectionBox(startClientX, startClientY, currentClientX, currentClientY) {
  if (!previewContainer || !zoomSelectionBox) {
    return;
  }

  const containerRect = previewContainer.getBoundingClientRect();
  const left = Math.min(startClientX, currentClientX) - containerRect.left;
  const top = Math.min(startClientY, currentClientY) - containerRect.top;
  const width = Math.abs(currentClientX - startClientX);
  const height = Math.abs(currentClientY - startClientY);

  zoomSelectionBox.style.display = 'block';
  zoomSelectionBox.style.left = `${String(Math.round(left))}px`;
  zoomSelectionBox.style.top = `${String(Math.round(top))}px`;
  zoomSelectionBox.style.width = `${String(Math.round(width))}px`;
  zoomSelectionBox.style.height = `${String(Math.round(height))}px`;
}

/**
 * Zooms the preview to fit the area defined by the given client-coordinate selection rectangle.
 *
 * @param {number} startClientX Selection start X in viewport coordinates.
 * @param {number} startClientY Selection start Y in viewport coordinates.
 * @param {number} endClientX Selection end X in viewport coordinates.
 * @param {number} endClientY Selection end Y in viewport coordinates.
 */
function zoomToSelection(startClientX, startClientY, endClientX, endClientY) {
  if (!image || !preview) {
    return;
  }

  const imageRect = image.getBoundingClientRect();
  const pane = getMainPaneRect();
  if (isSideBySideCompareActive() && startClientX > pane.right) {
    // The selection was drawn on the right image, which shows the same region.
    startClientX -= pane.width + SIDE_BY_SIDE_GAP_PX;
    endClientX -= pane.width + SIDE_BY_SIDE_GAP_PX;
  }
  const currentZoom = getDisplayedZoom();

  if (currentZoom <= 0 || imageRect.width <= 0 || imageRect.height <= 0) {
    return;
  }

  const visibleRight = Math.min(imageRect.right, pane.right);
  const clampedStartX = clamp(startClientX, imageRect.left, visibleRight);
  const clampedStartY = clamp(startClientY, imageRect.top, imageRect.bottom);
  const clampedEndX = clamp(endClientX, imageRect.left, visibleRight);
  const clampedEndY = clamp(endClientY, imageRect.top, imageRect.bottom);

  const selectedDisplayWidth = Math.abs(clampedEndX - clampedStartX);
  const selectedDisplayHeight = Math.abs(clampedEndY - clampedStartY);
  const minimumSelectionSize = 6;

  if (selectedDisplayWidth < minimumSelectionSize || selectedDisplayHeight < minimumSelectionSize) {
    return;
  }

  const selectedNaturalWidth = selectedDisplayWidth / currentZoom;
  const selectedNaturalHeight = selectedDisplayHeight / currentZoom;
  if (selectedNaturalWidth <= 0 || selectedNaturalHeight <= 0) {
    return;
  }

  const targetZoomForWidth = pane.width / selectedNaturalWidth;
  const targetZoomForHeight = pane.height / selectedNaturalHeight;
  const targetZoom = clamp(Math.min(targetZoomForWidth, targetZoomForHeight), MIN_ZOOM, MAX_ZOOM);

  const selectionCenterClientX = (clampedStartX + clampedEndX) / 2;
  const selectionCenterClientY = (clampedStartY + clampedEndY) / 2;
  const selectionCenterNaturalX = (selectionCenterClientX - imageRect.left) / currentZoom;
  const selectionCenterNaturalY = (selectionCenterClientY - imageRect.top) / currentZoom;

  setZoom(targetZoom);

  requestAnimationFrame(() => {
    if (!image || !preview) {
      return;
    }

    const nextImageRect = image.getBoundingClientRect();
    const nextPane = getMainPaneRect();
    const targetClientX = nextImageRect.left + selectionCenterNaturalX * targetZoom;
    const targetClientY = nextImageRect.top + selectionCenterNaturalY * targetZoom;
    const viewportCenterX = nextPane.left + nextPane.width / 2;
    const viewportCenterY = nextPane.top + nextPane.height / 2;

    preview.scrollLeft += targetClientX - viewportCenterX;
    preview.scrollTop += targetClientY - viewportCenterY;
  });
}

/**
 * Ends the active area-zoom selection, releases pointer capture and hides the selection box.
 */
function finishSelection() {
  if (!previewBody) {
    return;
  }

  isSelectingZoomArea = false;
  if (selectionPointerId !== null && previewBody.hasPointerCapture(selectionPointerId)) {
    previewBody.releasePointerCapture(selectionPointerId);
  }
  selectionPointerId = null;
  hideSelectionBox();
}

/**
 * Ends a pan-drag interaction on the preview, removing the dragging CSS class and
 * releasing pointer capture.
 *
 * @param {number} pointerId The pointer ID to release.
 */
function endPreviewDrag(pointerId) {
  if (!preview || !previewBody) {
    return;
  }

  isDragging = false;
  preview.classList.remove('dragging');
  if (previewBody.hasPointerCapture(pointerId)) {
    previewBody.releasePointerCapture(pointerId);
  }
}

/**
 * Calculates and applies the fit-to-viewport size for the preview image(s).
 */
function applyFitSizing() {
  if (!image || !preview || !previewBody) {
    return;
  }

  const naturalWidth = image.naturalWidth;
  const naturalHeight = image.naturalHeight;

  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return;
  }

  const { width: viewportWidth, height: viewportHeight } = getMainPaneRect();
  const sideBySideActive = isSideBySideCompareActive();
  const marginPx = sideBySideActive ? 12 : 0;
  const fitScale = Math.min((viewportWidth - marginPx) / naturalWidth, (viewportHeight - marginPx) / naturalHeight);
  const safeScale = Number.isFinite(fitScale) && fitScale > 0 ? fitScale : 1;
  const fitWidth = Math.max(1, Math.round(naturalWidth * safeScale));

  image.style.width = `${String(fitWidth)}px`;
  if (compareImage) {
    compareImage.style.width = `${String(fitWidth)}px`;
  }

  if (sideBySideActive) {
    applyCompareSplit();
  } else {
    previewBody.style.width = '100%';
    previewBody.style.height = '100%';
  }
}

/**
 * Updates the pan-enabled CSS class based on whether the image overflows the preview viewport.
 * Optionally resets scroll position when content fits.
 *
 * @param {boolean} resetScrollWhenNotPannable When true, resets scroll to 0 if content fits.
 */
function updatePanAvailability(resetScrollWhenNotPannable) {
  if (!preview) {
    return;
  }

  const isPannable = preview.scrollWidth > preview.clientWidth + 1
    || preview.scrollHeight > preview.clientHeight + 1;
  preview.classList.toggle('pan-enabled', isPannable);

  if (!isPannable) {
    preview.classList.remove('dragging');
    isDragging = false;

    if (resetScrollWhenNotPannable) {
      preview.scrollLeft = 0;
      preview.scrollTop = 0;
    }
  }
}

/**
 * Refreshes the zoom label, image dimensions, compare split and overview map to reflect
 * the current zoom/fit state.
 */
function updateView() {
  if (!image || !zoomLabel || !preview || !previewBody) {
    return;
  }

  if (fitMode) {
    applyFitSizing();
    updatePanAvailability(true);

    if (fitReflowFrameId !== null) {
      cancelAnimationFrame(fitReflowFrameId);
    }
    fitReflowFrameId = requestAnimationFrame(() => {
      applyFitSizing();
      applyCompareSplit();
      updatePanAvailability(false);
      fitReflowFrameId = null;
    });

    zoomLabel.textContent = 'Fit';
    applyCompareSplit();
    requestOverviewMapViewportUpdate();
    renderCropSelectionBox();
    return;
  }

  if (image.naturalWidth > 0) {
    const renderedWidth = Math.round(image.naturalWidth * zoom);
    image.style.width = `${String(renderedWidth)}px`;
    if (compareImage) {
      compareImage.style.width = `${String(renderedWidth)}px`;
    }
  }
  if (isSideBySideCompareActive()) {
    applyCompareSplit();
  } else {
    previewBody.style.width = 'max-content';
    previewBody.style.height = 'max-content';
  }
  updatePanAvailability(true);

  zoomLabel.textContent = `${String(Math.round(zoom * 100))}%`;
  applyCompareSplit();
  requestOverviewMapViewportUpdate();
  renderCropSelectionBox();
}

/**
 * Sets an explicit zoom level, exiting fit mode.
 *
 * @param {number} nextZoom Desired zoom level (clamped to [MIN_ZOOM, MAX_ZOOM]).
 */
function setZoom(nextZoom) {
  fitMode = false;
  zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
  updateView();
}

/**
 * Returns the current effective zoom level as rendered-pixels / natural-pixels.
 *
 * @returns {number} Current display zoom ratio.
 */
function getDisplayedZoom() {
  if (!image || image.naturalWidth <= 0) {
    return 1;
  }

  const renderedWidth = image.getBoundingClientRect().width;
  if (renderedWidth <= 0) {
    return 1;
  }

  return renderedWidth / image.naturalWidth;
}

/**
 * Increments or decrements the current zoom by the given delta, exiting fit mode.
 *
 * @param {number} delta Zoom delta to apply (positive = zoom in).
 */
function applyZoomDelta(delta) {
  const baseZoom = fitMode ? getDisplayedZoom() : zoom;
  setZoom(baseZoom + delta);
}

/**
 * Resets zoom to 100% and exits fit mode.
 */
function resetZoom() {
  fitMode = false;
  zoom = 1;
  updateView();
}

/**
 * Activates fit-to-viewport mode.
 */
function setFitMode() {
  fitMode = true;
  updateView();
}

/**
 * Toggles the current image view between fit mode and 100% zoom.
 */
function toggleFitAndActualSize() {
  if (fitMode) {
    resetZoom();
    return;
  }

  setFitMode();
}

/**
 * Checks whether a client point is inside an element rendered rectangle.
 * @param {Element | null | undefined} element Target element.
 * @param {number} clientX Pointer X position in client coordinates.
 * @param {number} clientY Pointer Y position in client coordinates.
 * @returns {boolean} True when the point falls inside the element rectangle.
 */
function isClientPointInsideElementRect(element, clientX, clientY) {
  if (!element) {
    return false;
  }

  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return false;
  }

  return clientX >= rect.left
    && clientX <= rect.right
    && clientY >= rect.top
    && clientY <= rect.bottom;
}

/**
 * Returns true when the double click occurred over one of the rendered images.
 * @param {MouseEvent} event Double-click event.
 * @returns {boolean} True when the event target is a rendered preview image.
 */
function isDoubleClickOnPreviewImage(event) {
  if (!image) {
    return false;
  }

  const isOnMainImage = isClientPointInsideElementRect(image, event.clientX, event.clientY);
  if (isOnMainImage) {
    return true;
  }

  const isOnCompareImage = compareImage
    && !compareImage.classList.contains('is-hidden')
    && isClientPointInsideElementRect(compareImage, event.clientX, event.clientY);

  return Boolean(isOnCompareImage);
}

/**
 * Determines and applies the best initial view mode (fit or 100%) for the currently loaded image.
 * Retries up to 12 times via rAF when layout dimensions are not yet available.
 *
 * @param {number} token Decision token used to discard stale callbacks.
 * @param {number} [attempt=0] Current retry attempt count.
 */
function applyInitialViewModeForCurrentImage(token, attempt = 0) {
  if (token !== initialViewModeDecisionToken || !image || !preview) {
    return;
  }

  const naturalWidth = image.naturalWidth;
  const naturalHeight = image.naturalHeight;
  const viewportWidth = preview.clientWidth;
  const viewportHeight = preview.clientHeight;

  if (naturalWidth <= 0 || naturalHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    if (attempt >= 12) {
      // Safe fallback when layout info is still unavailable.
      fitMode = true;
      zoom = 1;
      updateView();
      return;
    }

    requestAnimationFrame(() => {
      applyInitialViewModeForCurrentImage(token, attempt + 1);
    });
    return;
  }

  const shouldUse100Percent = naturalWidth <= viewportWidth && naturalHeight <= viewportHeight;
  fitMode = !shouldUse100Percent;
  zoom = 1;
  updateView();
}

/**
 * Increments the decision token and starts the initial view mode selection process.
 */
function scheduleInitialViewModeDecision() {
  initialViewModeDecisionToken += 1;
  const decisionToken = initialViewModeDecisionToken;
  applyInitialViewModeForCurrentImage(decisionToken, 0);
}
