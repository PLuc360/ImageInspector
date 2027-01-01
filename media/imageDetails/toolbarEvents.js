/**
 * Toolbar and comparison controls events.
 */

bindPressAndHoldAction(zoomInButton, () => {
  zoomBy(ZOOM_STEP_FACTOR);
});

bindPressAndHoldAction(zoomOutButton, () => {
  zoomBy(1 / ZOOM_STEP_FACTOR);
});

bindClickAction(zoomResetButton, () => {
  resetZoom();
});

bindClickAction(zoomFitButton, () => {
  setFitMode();
});

zoomLevelSelect?.addEventListener('change', () => {
  const { value } = zoomLevelSelect;
  // The list always shows the current level, and gives the keyboard back to the image.
  zoomLevelSelect.selectedIndex = 0;
  zoomLevelSelect.blur();
  if (value === 'fit') {
    setFitMode();
  } else {
    setZoom(Number(value) * getActualSizeZoom());
  }
});

bindClickAction(customBackgroundToggleButton, () => {
  setCustomBackgroundEnabled(!customBackgroundEnabled);
});

bindClickAction(antialiasingToggleButton, () => {
  setAntialiasingEnabled(!antialiasingEnabled);
});

bindClickAction(rotateLeftButton, () => {
  rotatePreviewImage(-1);

  if (saveEditsToOriginalFile) {
    vscode?.postMessage({ type: 'rotate-image', direction: 'left' });
  }
});

bindClickAction(rotateRightButton, () => {
  rotatePreviewImage(1);

  if (saveEditsToOriginalFile) {
    vscode?.postMessage({ type: 'rotate-image', direction: 'right' });
  }
});

bindClickAction(mirrorHorizontalButton, () => {
  mirrorPreviewImageHorizontally();

  if (saveEditsToOriginalFile) {
    vscode?.postMessage({ type: 'mirror-image', axis: 'horizontal' });
  }
});

bindClickAction(mirrorVerticalButton, () => {
  mirrorPreviewImageVertically();

  if (saveEditsToOriginalFile) {
    vscode?.postMessage({ type: 'mirror-image', axis: 'vertical' });
  }
});

bindClickAction(zoomSelectButton, () => {
  setSelectionMode(!selectionMode);
});

bindClickAction(cropAutoButton, () => {
  triggerAutoCrop();
});

cropSensitivityInput?.addEventListener('input', () => {
  const nextTolerance = Number(cropSensitivityInput.value);
  if (!Number.isFinite(nextTolerance)) {
    return;
  }

  autoCropColorTolerance = nextTolerance;
  scheduleCropDetection();
});

cropSensitivityInput?.addEventListener('change', () => {
  vscode?.postMessage({ type: 'set-auto-crop-sensitivity', value: Number(cropSensitivityInput.value) });
});

cropSensitivityInput?.addEventListener('pointerup', () => {
  // The arrow keys must move the selection again, instead of the slider.
  cropSensitivityInput.blur();
});

bindClickAction(cropApplyButton, () => {
  applyCropDraftSelection();
});

bindClickAction(transformUndoButton, () => {
  resetCropOrUndoLastTransform();
});

bindClickAction(transformRedoButton, () => {
  redoLastTransform();
});

pipetteColorFormatSelect?.addEventListener('change', () => {
  vscode?.postMessage({ type: 'set-pipette-color-format', format: pipetteColorFormatSelect.value });
});

bindClickAction(deleteImageButton, () => {
  postImageFileMessage('delete-image');
});

bindClickAction(infoToggleButton, () => {
  const isCurrentlyHidden = infoOverlay?.classList.contains('is-hidden') ?? true;
  setInfoOverlayVisible(isCurrentlyHidden);
});

bindClickAction(compareToolButton, () => {
  if (!hasComparisonImage()) {
    enableSideBySideOnNextComparePick = false;
    vscode?.postMessage({ type: 'pick-compare-image' });
    return;
  }

  if (isSideBySideCompareActive()) {
    setCompareViewMode('split');
    return;
  }

  vscode?.postMessage({ type: 'clear-compare-image' });
  clearComparisonImage();
});

bindClickAction(comparePickButton, () => {
  enableSideBySideOnNextComparePick = false;
  vscode?.postMessage({ type: 'pick-compare-image' });
});

bindClickAction(compareSideBySideButton, () => {
  if (!hasComparisonImage()) {
    enableSideBySideOnNextComparePick = true;
    vscode?.postMessage({ type: 'pick-compare-image' });
    return;
  }

  if (isSideBySideCompareActive()) {
    vscode?.postMessage({ type: 'clear-compare-image' });
    clearComparisonImage();
    return;
  }

  setCompareViewMode('side-by-side');
});

bindClickAction(compareOrientationButton, () => {
  if (isSideBySideCompareActive()) {
    return;
  }

  compareOrientation = compareOrientation === 'vertical' ? 'horizontal' : 'vertical';
  updateCompareControlsUi();
  applyCompareSplit();
});

bindClickAction(compareDiffPrevButton, () => {
  if (!isSideBySideCompareActive() || compareDiffRegions.length === 0 || compareDiffCurrentIndex <= 0) {
    return;
  }

  compareDiffCurrentIndex -= 1;
  renderCompareDifferenceOverlay();
  centerPreviewOnActiveDifferenceIfEnabled();
});

bindClickAction(compareDiffNextButton, () => {
  if (!isSideBySideCompareActive() || compareDiffRegions.length === 0 || compareDiffCurrentIndex >= compareDiffRegions.length - 1) {
    return;
  }

  compareDiffCurrentIndex += 1;
  renderCompareDifferenceOverlay();
  centerPreviewOnActiveDifferenceIfEnabled();
});

bindClickAction(compareDiffTargetButton, () => {
  if (!isSideBySideCompareActive()) {
    return;
  }

  if (compareDiffOverlayTarget === 'left') {
    compareDiffOverlayTarget = 'right';
  } else if (compareDiffOverlayTarget === 'right') {
    compareDiffOverlayTarget = 'both';
  } else {
    compareDiffOverlayTarget = 'left';
  }

  renderCompareDifferenceOverlay();
  centerPreviewOnActiveDifferenceIfEnabled();
});

bindClickAction(compareDiffAllButton, () => {
  if (!isSideBySideCompareActive() || compareDiffRegions.length === 0) {
    return;
  }

  compareDiffShowAllEnabled = !compareDiffShowAllEnabled;
  renderCompareDifferenceOverlay();

  if (compareDiffAutoCenterEnabled) {
    centerPreviewOnActiveDifferenceIfEnabled();
  }
});

bindClickAction(compareDiffAutoCenterButton, () => {
  if (!isSideBySideCompareActive() || compareDiffRegions.length === 0) {
    return;
  }

  compareDiffAutoCenterEnabled = !compareDiffAutoCenterEnabled;
  updateCompareDiffNavigationUi();

  if (compareDiffAutoCenterEnabled) {
    centerPreviewOnActiveDifferenceIfEnabled();
  }
});

compareSlider?.addEventListener('input', () => {
  if (isSideBySideCompareActive()) {
    return;
  }

  const nextValue = Number.parseFloat(compareSlider.value);
  if (!Number.isFinite(nextValue)) {
    return;
  }

  compareSplitPercent = clamp(nextValue, 0, 100);
  applyCompareSplit();
});

compareDiffSensitivitySlider?.addEventListener('input', () => {
  if (!(compareDiffSensitivitySlider instanceof HTMLInputElement)) {
    return;
  }

  applyCompareDiffSensitivity(compareDiffSensitivitySlider.value);

  try {
    localStorage.setItem(COMPARE_DIFF_SENSITIVITY_STORAGE_KEY, String(compareDiffSensitivity));
  } catch {
    // Ignore storage errors.
  }

  if (isSideBySideCompareActive()) {
    scheduleCompareDifferenceAnalysis(COMPARE_DIFF_SLIDER_DELAY_MS);
  }
});

compareDivider?.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !compareEnabled || !hasComparisonImage() || isSideBySideCompareActive()) {
    return;
  }

  isDraggingCompareDivider = true;
  compareDividerPointerId = event.pointerId;
  compareDivider.setPointerCapture(event.pointerId);
  updateCompareSplitFromClientPosition(event.clientX, event.clientY);
  stopEvent(event);
});

compareDivider?.addEventListener('pointermove', (event) => {
  if (!isDraggingCompareDivider || compareDividerPointerId !== event.pointerId) {
    return;
  }

  scheduleCompareDividerSplitUpdate(event.clientX, event.clientY);
  stopEvent(event);
});

compareDivider?.addEventListener('pointerup', (event) => {
  if (!isDraggingCompareDivider || compareDividerPointerId !== event.pointerId) {
    return;
  }

  endCompareDividerDrag(event.pointerId);
  stopEvent(event);
});

compareDivider?.addEventListener('pointercancel', (event) => {
  if (!isDraggingCompareDivider || compareDividerPointerId !== event.pointerId) {
    return;
  }

  endCompareDividerDrag(event.pointerId);
  stopEvent(event);
});

compareDivider?.addEventListener('dblclick', (event) => {
  if (!compareEnabled || !hasComparisonImage() || isSideBySideCompareActive()) {
    return;
  }

  compareSplitPercent = 50;
  syncCompareSliderToSplitPercent();
  applyCompareSplit();
  stopEvent(event);
});

zoomToolbar?.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
});

zoomToolbar?.addEventListener('pointerdown', (event) => {
  const toolbarButton = event.target instanceof Element
    ? event.target.closest('button')
    : null;

  if (!toolbarButton) {
    return;
  }

  showToolbarClickHalo(toolbarButton);
}, true);

zoomToolbar?.addEventListener('click', (event) => {
  if (event.detail !== 0) {
    return;
  }

  const toolbarButton = event.target instanceof Element
    ? event.target.closest('button')
    : null;

  if (!toolbarButton) {
    return;
  }

  showToolbarClickHalo(toolbarButton);
}, true);

compareControls?.addEventListener('pointerdown', (event) => {
  const compareButton = event.target instanceof Element
    ? event.target.closest('button')
    : null;

  if (!compareButton) {
    return;
  }

  showToolbarClickHalo(compareButton);
}, true);

compareControls?.addEventListener('click', (event) => {
  if (event.detail !== 0) {
    return;
  }

  const compareButton = event.target instanceof Element
    ? event.target.closest('button')
    : null;

  if (!compareButton) {
    return;
  }

  showToolbarClickHalo(compareButton);
}, true);

infoOverlay?.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
});

infoOverlayHandle?.addEventListener('pointerdown', (event) => {
  if (!previewContainer || !infoOverlay || event.button !== 0) {
    return;
  }

  const previewRect = previewContainer.getBoundingClientRect();
  const overlayRect = infoOverlay.getBoundingClientRect();

  isDraggingOverlay = true;
  overlayPointerOffsetX = event.clientX - overlayRect.left;
  overlayPointerOffsetY = event.clientY - overlayRect.top;

  const currentLeft = overlayRect.left - previewRect.left;
  const currentTop = overlayRect.top - previewRect.top;
  applyInfoOverlayPosition(currentLeft, currentTop);

  overlayDragPointerId = event.pointerId;
  infoOverlayHandle.setPointerCapture(event.pointerId);
  stopEvent(event);
});

window.addEventListener('pointermove', handleWindowPointerMove);

window.addEventListener('pointerup', handleWindowPointerRelease);

window.addEventListener('pointercancel', handleWindowPointerRelease);

window.addEventListener('blur', handleWindowBlur);
