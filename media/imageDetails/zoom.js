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

  const selectionCenterClientX = (clampedStartX + clampedEndX) / 2;
  const selectionCenterClientY = (clampedStartY + clampedEndY) / 2;
  const selectionCenterNaturalX = (selectionCenterClientX - imageRect.left) / currentZoom;
  const selectionCenterNaturalY = (selectionCenterClientY - imageRect.top) / currentZoom;

  setZoom(Math.min(targetZoomForWidth, targetZoomForHeight));
  const nextPane = getMainPaneRect();
  scrollToImagePoint(
    { x: selectionCenterNaturalX, y: selectionCenterNaturalY },
    { x: nextPane.left + nextPane.width / 2, y: nextPane.top + nextPane.height / 2 }
  );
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
 * Returns the zoom that makes the whole image fit in the view.
 *
 * @returns {number} Ratio between CSS pixels and image pixels.
 */
function getFitZoom() {
  const { width, height } = getMainPaneRect();
  const marginPx = isSideBySideCompareActive() ? 12 : 0;
  const fitZoom = Math.min((width - marginPx) / image.naturalWidth, (height - marginPx) / image.naturalHeight);
  return Number.isFinite(fitZoom) && fitZoom > 0 ? fitZoom : 1;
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

  const fitWidth = Math.max(1, Math.round(naturalWidth * getFitZoom()));

  image.style.width = `${String(fitWidth)}px`;
  if (compareImage) {
    compareImage.style.width = `${String(fitWidth)}px`;
  }

  if (isSideBySideCompareActive()) {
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
 * Displays the current zoom level.
 */
function updateZoomLabel() {
  const percentage = `${String(Math.round((getDisplayedZoom() / getActualSizeZoom()) * 100))}%`;
  zoomLabel.textContent = fitMode ? `Fit ${percentage}` : percentage;
}

/**
 * Refreshes the zoom label, image dimensions, compare split and overview map to reflect
 * the current zoom/fit state.
 */
function updateView() {
  if (!image || !zoomLabel || !preview || !previewBody) {
    return;
  }

  if (fitReflowFrameId !== null) {
    cancelAnimationFrame(fitReflowFrameId);
    fitReflowFrameId = null;
  }

  if (fitMode) {
    applyFitSizing();
    updatePanAvailability(true);

    fitReflowFrameId = requestAnimationFrame(() => {
      applyFitSizing();
      applyCompareSplit();
      updatePanAvailability(false);
      updateZoomLabel();
      fitReflowFrameId = null;
    });

    updateZoomLabel();
    applyCompareSplit();
    requestOverviewMapViewportUpdate();
    requestPipetteLoupeUpdate();
    renderCropSelectionBox();
    return;
  }

  if (image.naturalWidth > 0) {
    // A whole number of screen pixels keeps the image sharp at 100%.
    const actualSizeZoom = getActualSizeZoom();
    const renderedWidth = Math.max(1, Math.round((image.naturalWidth * zoom) / actualSizeZoom)) * actualSizeZoom;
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

  updateZoomLabel();
  applyCompareSplit();
  requestOverviewMapViewportUpdate();
  requestPipetteLoupeUpdate();
  renderCropSelectionBox();
}

/**
 * Returns the zoom that displays one image pixel on one screen pixel.
 *
 * It differs from 1 when the system or VS Code enlarges the display.
 *
 * @returns {number} Ratio between CSS pixels and image pixels.
 */
function getActualSizeZoom() {
  return 1 / (window.devicePixelRatio || 1);
}

/**
 * Scrolls the preview to bring an image point under a screen position, as far as the scroll area allows.
 *
 * @param {{ x: number; y: number }} imagePoint Point in image pixels.
 * @param {{ x: number; y: number }} position Position in viewport coordinates.
 */
function scrollToImagePoint(imagePoint, position) {
  const imageRect = image.getBoundingClientRect();
  const displayedZoom = getDisplayedZoom();
  preview.scrollLeft += imageRect.left + imagePoint.x * displayedZoom - position.x;
  preview.scrollTop += imageRect.top + imagePoint.y * displayedZoom - position.y;
}

/**
 * Sets an explicit zoom level, exiting fit mode. The image point under the anchor stays in place.
 *
 * @param {number} nextZoom Wanted ratio between CSS pixels and image pixels.
 * @param {{ x: number; y: number } | null} [anchor] Fixed position in viewport coordinates, the center of the view by default.
 */
function setZoom(nextZoom, anchor = null) {
  if (!image || !preview) {
    return;
  }

  const pane = getMainPaneRect();
  const position = anchor ? { ...anchor } : { x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 };
  if (isSideBySideCompareActive() && position.x > pane.right) {
    // The right image shows the same region as the left one.
    position.x -= pane.width + SIDE_BY_SIDE_GAP_PX;
  }

  const imagePoint = getNaturalImagePointFromClient(position.x, position.y);
  const actualSizeZoom = getActualSizeZoom();
  const fitZoom = getFitZoom();
  // Very large or very small images can fit the view outside the usual limits.
  zoom = clamp(nextZoom, Math.min(MIN_ZOOM * actualSizeZoom, fitZoom), Math.max(MAX_ZOOM * actualSizeZoom, fitZoom));
  fitMode = false;
  updateView();

  if (imagePoint) {
    scrollToImagePoint(imagePoint, position);
  }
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
 * Multiplies the current zoom, exiting fit mode. Crossing 100% stops on it.
 *
 * @param {number} factor Zoom factor, above 1 to zoom in.
 * @param {{ x: number; y: number } | null} [anchor] Fixed position in viewport coordinates, the center of the view by default.
 */
function zoomBy(factor, anchor = null) {
  const currentZoom = fitMode ? getDisplayedZoom() : zoom;
  const nextZoom = currentZoom * factor;
  const actualSizeZoom = getActualSizeZoom();
  const isActualSize = Math.abs(currentZoom / actualSizeZoom - 1) < 1e-6;
  const crossesActualSize = (currentZoom < actualSizeZoom) !== (nextZoom < actualSizeZoom);
  setZoom(!isActualSize && crossesActualSize ? actualSizeZoom : nextZoom, anchor);
}

/**
 * Shows the image at 100%, one image pixel on one screen pixel.
 *
 * @param {{ x: number; y: number } | null} [anchor] Fixed position in viewport coordinates, the center of the view by default.
 */
function resetZoom(anchor = null) {
  setZoom(getActualSizeZoom(), anchor);
}

/**
 * Keeps the zoom percentage when the display scale changes, for example on another screen.
 */
function handlePixelRatioChange() {
  if (window.devicePixelRatio === lastPixelRatio) {
    return;
  }

  zoom *= lastPixelRatio / window.devicePixelRatio;
  lastPixelRatio = window.devicePixelRatio;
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
 *
 * @param {{ x: number; y: number }} anchor Position to keep in place, in viewport coordinates.
 */
function toggleFitAndActualSize(anchor) {
  if (fitMode) {
    resetZoom(anchor);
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
      zoom = getActualSizeZoom();
      updateView();
      return;
    }

    requestAnimationFrame(() => {
      applyInitialViewModeForCurrentImage(token, attempt + 1);
    });
    return;
  }

  const actualSizeZoom = getActualSizeZoom();
  fitMode = naturalWidth * actualSizeZoom > viewportWidth || naturalHeight * actualSizeZoom > viewportHeight;
  zoom = actualSizeZoom;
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
