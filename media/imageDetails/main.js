/**
 * Keyboard, messages and initialization. Loaded last.
 */

const IS_MAC = navigator.userAgent.includes('Mac');

/**
 * Requests an action on the displayed image file.
 *
 * @param {string} type Message type.
 * @param {object} [fields] Additional message fields.
 */
function postImageFileMessage(type, fields = {}) {
  vscode?.postMessage({ type, filePath: layoutElement?.dataset.filePath, ...fields });
}

window.addEventListener('keydown', (event) => {
  const key = event.key;
  const code = event.code;
  const hasCtrlOrMeta = event.ctrlKey || event.metaKey;
  const isInList = event.target instanceof HTMLSelectElement;

  if (cropMode && key === 'Enter' && !isInList) {
    event.preventDefault();
    applyCropDraftSelection();
    return;
  }

  if (hasCtrlOrMeta && key.toLowerCase() === 'z' && !event.shiftKey && (cropMode || imageTransformOperations.length > 0 || persistedUndoAvailable)) {
    event.preventDefault();
    resetCropOrUndoLastTransform();
    return;
  }

  if ((hasCtrlOrMeta && key.toLowerCase() === 'y') || (hasCtrlOrMeta && event.shiftKey && key.toLowerCase() === 'z')) {
    if (!cropMode && (imageTransformRedoOperations.length > 0 || persistedRedoAvailable)) {
      event.preventDefault();
      redoLastTransform();
      return;
    }
  }

  if (pipetteMode && key === 'Escape') {
    event.preventDefault();
    setPipetteMode(false);
    return;
  }

  if (cropMode && key === 'Escape') {
    event.preventDefault();
    setCropMode(false);
    return;
  }

  // Shortcuts with Ctrl or Cmd are VS Code keybindings. VS Code receives every key, so handling them here would zoom twice.
  if (!hasCtrlOrMeta && !event.altKey && !isInList) {
    if (key === '+') {
      event.preventDefault();
      zoomBy(ZOOM_STEP_FACTOR);
      return;
    }

    if (key === '-') {
      event.preventDefault();
      zoomBy(1 / ZOOM_STEP_FACTOR);
      return;
    }

    if (code === 'Digit0' || code === 'Numpad0') {
      event.preventDefault();
      resetZoom();
      return;
    }

    if (key.toLowerCase() === 'f') {
      event.preventDefault();
      setFitMode();
      return;
    }

    if (hasComparisonImage() && !cropMode) {
      if (key.toLowerCase() === 'x') {
        event.preventDefault();
        setOtherImageShown(true);
        return;
      }

      if (key.toLowerCase() === 'n' || key.toLowerCase() === 'p') {
        event.preventDefault();
        selectNextDifference(key.toLowerCase() === 'n' ? 1 : -1);
        return;
      }
    }
  }

  if (key === 'Escape' && selectionMode) {
    event.preventDefault();
    finishSelection();
    setSelectionMode(false);
    return;
  }

  if (shouldIgnoreGalleryNavigationTarget(event.target)) {
    return;
  }

  const isDeleteKey = key === 'Delete' || (IS_MAC && event.metaKey && key === 'Backspace');
  if (isDeleteKey && !event.repeat && !cropMode) {
    event.preventDefault();
    postImageFileMessage('delete-image');
    return;
  }

  if (handleCropArrowKey(event)) {
    return;
  }

  if (!galleryNavigationEnabled || cropMode) {
    return;
  }

  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return;
  }

  if (key === 'ArrowLeft') {
    event.preventDefault();
    requestGalleryNavigation('prev');
    return;
  }

  if (key === 'ArrowRight') {
    event.preventDefault();
    requestGalleryNavigation('next');
  }
});

window.addEventListener('keyup', (event) => {
  if (event.key.toLowerCase() === 'x') {
    setOtherImageShown(false);
  }
});

preview?.addEventListener('contextmenu', (event) => {
  showImageContextMenu(event, [
    {
      label: 'Copy image',
      run: () => copyImageToClipboard(loadImageForCopy(image.currentSrc), {
        postMessage: ({ error }) => postImageFileMessage('copy-image-result', { error })
      })
    },
    { label: 'Copy path', run: () => postImageFileMessage('copy-image-paths') },
    { label: REVEAL_IMAGE_LABEL, run: () => postImageFileMessage('reveal-image') },
    null,
    { label: 'Rename...', run: () => postImageFileMessage('rename-image') },
    { label: 'Delete image', shortcut: IS_MAC ? '⌘⌫' : 'Del', run: () => postImageFileMessage('delete-image') }
  ]);
});

galleryNavPrevButton?.addEventListener('click', () => {
  if (galleryNavPrevButton instanceof HTMLElement) {
    showToolbarClickHalo(galleryNavPrevButton);
  }
  requestGalleryNavigation('prev');
});

galleryNavNextButton?.addEventListener('click', () => {
  if (galleryNavNextButton instanceof HTMLElement) {
    showToolbarClickHalo(galleryNavNextButton);
  }
  requestGalleryNavigation('next');
});

image?.addEventListener('load', () => {
  image.setAttribute('draggable', 'false');
  syncActiveIcoGalleryItemFromImage();
  syncOverviewMapSource();
  clearReadableCanvases();
  cropImageData = null;
  cropRatioBaseBounds = cropDraftBounds ? normalizeCropBounds(cropDraftBounds) : null;
  cropDraftBounds = cropDraftBounds ? fitCropBoundsToRatio(cropDraftBounds) : null;
  cropDefaultBounds = cropDefaultBounds ? normalizeCropBounds(cropDefaultBounds) : null;
  scheduleInitialViewModeDecision();
  requestOverviewMapViewportUpdate();
  updateCropModeUi();

  if (isDifferenceAnalysisActive()) {
    scheduleCompareDifferenceAnalysis();
  }
});

for (const eventName of ['load', 'error']) {
  compareImage?.addEventListener(eventName, () => {
    compareImage.setAttribute('draggable', 'false');
    clearReadableCanvases();
    applyCompareSplit();

    if (isDifferenceAnalysisActive()) {
      scheduleCompareDifferenceAnalysis();
    }
  });
}

window.addEventListener('message', (event) => {
  const message = event.data;
  if (!message || typeof message.type !== 'string') {
    return;
  }

  switch (message.type) {
    case 'zoom-in':
      zoomBy(ZOOM_STEP_FACTOR);
      break;
    case 'zoom-out':
      zoomBy(1 / ZOOM_STEP_FACTOR);
      break;
    case 'zoom-reset':
      resetZoom();
      break;
    case 'zoom-fit':
      setFitMode();
      break;
    case 'set-compare-image':
      if (typeof message.source === 'string') {
        setComparisonImage(message);
      }
      break;
    case 'clear-compare-image':
      clearComparisonImage();
      break;
    case 'update-settings':
      if (message.settings && typeof message.settings === 'object') {
        applyToolbarPosition(typeof message.settings.toolbarPosition === 'string' ? message.settings.toolbarPosition : 'top');
        applyThemeAccentRgb(typeof message.settings.themeAccentRgb === 'string' ? message.settings.themeAccentRgb : '');
        applyPreviewBackgroundRgb(typeof message.settings.previewBackgroundRgb === 'string' ? message.settings.previewBackgroundRgb : '');
        saveEditsToOriginalFile = toBooleanFlag(
          message.settings.saveEditsToOriginalFile,
          saveEditsToOriginalFile
        );
        updateEditButtonsAvailability();
        if (Number.isFinite(message.settings.autoCropSensitivity) && cropSensitivityInput) {
          autoCropColorTolerance = toClampedInteger(message.settings.autoCropSensitivity, 0, 64, autoCropColorTolerance);
          cropSensitivityInput.value = String(autoCropColorTolerance);
        }
        applyLoupeSettings({
          diameter: message.settings.pipetteLoupeDiameter,
          virtualResolution: message.settings.pipetteLoupeVirtualResolution,
          zoomAtMinImageZoom: message.settings.pipetteLoupeZoomAtMinImageZoom,
          zoomAtMaxImageZoom: message.settings.pipetteLoupeZoomAtMaxImageZoom
        });

        if (pipetteColorFormatSelect && typeof message.settings.pipetteColorFormat === 'string') {
          pipetteColorFormatSelect.value = message.settings.pipetteColorFormat;
        }

      }
      break;
    case 'image-edit-failed':
      discardPreviewTransforms();
      break;
    case 'update-gallery-navigation':
      applyGalleryNavigationState(message.navigation ?? {});
      break;
    default:
      break;
  }
});

initializeLoupeSettingsFromDom();
initializeThemeFromDom();
initializePreviewBackgroundFromDom();
initializeEditPersistenceSettingsFromDom();
initializeGalleryNavigationFromDom();
initializeCompareDiffSettingsFromDom();
initializeCustomBackgroundToggleState();
initializeAntialiasingState();
initializeCropRatio();
initializeInfoOverlayVisibility();
initializeInfoOverlayPosition();
initializeIcoGallery();
syncOverviewMapSource();
if (imageTransformOperations.length > 0) {
  void applyImageTransformToPreview();
}
if (layoutElement?.dataset.comparison) {
  setComparisonImage(JSON.parse(layoutElement.dataset.comparison));
} else {
  updateCompareControlsUi();
}
if (compareSlider) {
  compareSlider.value = String(compareSplitPercent);
}
updateSelectionModeUi();
updateCropModeUi();
updateView();

if (galleryNavigationEnabled && image) {
  // The neighbors are worth preparing even when this image is unreadable.
  if (image.complete) {
    postImageFileMessage('image-displayed');
  } else {
    for (const eventName of ['load', 'error']) {
      image.addEventListener(eventName, () => postImageFileMessage('image-displayed'), { once: true });
    }
  }
}

if (image?.complete && image.naturalWidth > 0 && image.naturalHeight > 0) {
  scheduleInitialViewModeDecision();
}

preview?.addEventListener('scroll', () => {
  updateCompareAfterScroll();
  requestOverviewMapViewportUpdate();
  requestPipetteLoupeUpdate();
  renderCropSelectionBox();
});

overviewMapImage?.addEventListener('load', () => {
  requestOverviewMapViewportUpdate();
});

overviewMapImage?.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) {
    return;
  }

  isDraggingOverviewMap = true;
  overviewMapDragPointerId = event.pointerId;
  overviewMapImage.setPointerCapture(event.pointerId);
  centerPreviewFromOverviewPointer(event.clientX, event.clientY);
  event.preventDefault();
});

overviewMapImage?.addEventListener('pointermove', (event) => {
  if (!isDraggingOverviewMap || overviewMapDragPointerId !== event.pointerId) {
    return;
  }

  centerPreviewFromOverviewPointer(event.clientX, event.clientY);
  event.preventDefault();
});

overviewMapImage?.addEventListener('pointerup', (event) => {
  endOverviewMapDrag(event.pointerId);
});

overviewMapImage?.addEventListener('pointercancel', (event) => {
  endOverviewMapDrag(event.pointerId);
});

window.addEventListener('resize', () => {
  handlePixelRatioChange();
  if (!infoOverlay) {
    return;
  }

  const left = Number.parseFloat(infoOverlay.style.left || '0');
  const top = Number.parseFloat(infoOverlay.style.top || '0');
  applyInfoOverlayPosition(left, top);

  if (fitMode) {
    updateView();
  } else {
    applyCompareSplit();
    requestOverviewMapViewportUpdate();
    renderCropSelectionBox();
  }
});
