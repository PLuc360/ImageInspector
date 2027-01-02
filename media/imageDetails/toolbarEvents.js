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

for (const [mode, button] of Object.entries(compareModeButtons)) {
  bindClickAction(button, () => {
    if (!hasComparisonImage()) {
      vscode?.postMessage({ type: 'pick-compare-image', mode });
      return;
    }

    if (isCompareModeActive(mode)) {
      vscode?.postMessage({ type: 'clear-compare-image' });
      clearComparisonImage();
      return;
    }

    setCompareViewMode(mode);
    saveCompareView();
  });
}

bindClickAction(comparePickButton, () => vscode?.postMessage({ type: 'pick-compare-image' }));

bindClickAction(compareSwapButton, () => vscode?.postMessage({ type: 'swap-compare-images' }));

bindClickAction(compareOrientationButton, () => {
  compareOrientation = compareOrientation === 'vertical' ? 'horizontal' : 'vertical';
  updateCompareControlsUi();
  applyCompareSplit();
  saveCompareView();
});

bindClickAction(compareDiffPrevButton, () => selectNextDifference(-1));

bindClickAction(compareDiffNextButton, () => selectNextDifference(1));

bindClickAction(compareDiffTargetButton, () => {
  compareDiffOverlayTarget = { left: 'right', right: 'both', both: 'left' }[compareDiffOverlayTarget];
  renderCompareDifferenceOverlay();
});

bindClickAction(compareDiffAllButton, () => {
  compareDiffShowAllEnabled = !compareDiffShowAllEnabled;
  renderCompareDifferenceOverlay();
});

bindClickAction(compareDiffZoomButton, () => {
  compareDiffZoomEnabled = !compareDiffZoomEnabled;
  updateCompareDiffNavigationUi();
  if (compareDiffZoomEnabled) {
    zoomToActiveDifference();
  }
});

compareSlider?.addEventListener('input', () => {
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

  if (isDifferenceAnalysisActive()) {
    // Updates the brightness of the differences at once.
    applyCompareSplit();
    scheduleCompareDifferenceAnalysis(COMPARE_DIFF_SLIDER_DELAY_MS);
  }
});

compareDivider?.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !isCompareModeActive('split')) {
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
  if (!isCompareModeActive('split')) {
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
