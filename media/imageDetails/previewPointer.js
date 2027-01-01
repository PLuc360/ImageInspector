/**
 * Mouse interactions with the preview.
 */

let isPreviewWheelZoomListenerActive = false;

/**
 * Handles Ctrl/Cmd + wheel zoom on the preview area.
 * @param {WheelEvent} event Wheel event from the preview area.
 */
function handlePreviewWheelZoom(event) {
  if (!event.ctrlKey && !event.metaKey) {
    return;
  }

  if (event.cancelable) {
    event.preventDefault();
  }
  const direction = event.deltaY < 0 ? 1 : -1;
  applyZoomDelta(direction * ZOOM_STEP);
}

/**
 * Zooms or scrolls the preview when the wheel is used over the crop box, which is outside the scrolled element.
 *
 * @param {WheelEvent} event Wheel event from the crop box.
 */
function handleCropBoxWheel(event) {
  if (event.ctrlKey || event.metaKey) {
    handlePreviewWheelZoom(event);
    return;
  }

  preview?.scrollBy(event.deltaX, event.deltaY);
}

/**
 * Enables non-passive wheel zoom handling only while modifiers are active.
 */
function enablePreviewWheelZoomListener() {
  if (isPreviewWheelZoomListenerActive || !preview) {
    return;
  }

  preview.addEventListener('wheel', handlePreviewWheelZoom, { passive: false });
  isPreviewWheelZoomListenerActive = true;
}

/**
 * Disables the non-passive wheel zoom handler when no longer needed.
 */
function disablePreviewWheelZoomListener() {
  if (!isPreviewWheelZoomListenerActive || !preview) {
    return;
  }

  preview.removeEventListener('wheel', handlePreviewWheelZoom);
  isPreviewWheelZoomListenerActive = false;
}

/**
 * Enables preview wheel-zoom handling while Ctrl or Cmd is pressed.
 *
 * @param {KeyboardEvent} event Keyboard event.
 */
function handlePreviewWheelModifierKeyDown(event) {
  if (event.key === 'Control' || event.key === 'Meta') {
    enablePreviewWheelZoomListener();
  }
}

/**
 * Disables preview wheel-zoom handling when modifier keys are released.
 *
 * @param {KeyboardEvent} event Keyboard event.
 */
function handlePreviewWheelModifierKeyUp(event) {
  if ((event.key === 'Control' || event.key === 'Meta') && !event.ctrlKey && !event.metaKey) {
    disablePreviewWheelZoomListener();
  }
}

/**
 * Gives focus back to the window when the preview receives a pointer press.
 */
function handlePreviewPointerFocus() {
  window.focus();
}

/**
 * Starts crop drawing, zoom selection, or panning when the preview is pressed.
 *
 * @param {PointerEvent} event Pointer event originating from the preview body.
 */
function handlePreviewPointerDown(event) {
  if (!preview || event.button !== 0) {
    return;
  }

  if (event.target instanceof Element && event.target.closest('.zoom-toolbar')) {
    return;
  }

  if (cropMode) {
    if (event.target instanceof Element && event.target.closest('#crop-selection-box')) {
      return;
    }

    beginCropDrawInteraction(event);
    return;
  }

  if (selectionMode) {
    isSelectingZoomArea = true;
    selectionPointerId = event.pointerId;
    selectionStartClientX = event.clientX;
    selectionStartClientY = event.clientY;
    drawSelectionBox(selectionStartClientX, selectionStartClientY, selectionStartClientX, selectionStartClientY);
    previewBody.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }

  const isPannable = preview.scrollWidth > preview.clientWidth + 1
    || preview.scrollHeight > preview.clientHeight + 1;
  preview.classList.toggle('pan-enabled', isPannable);

  if (!isPannable) {
    return;
  }

  isDragging = true;
  dragStartX = event.clientX;
  dragStartY = event.clientY;
  dragStartScrollLeft = preview.scrollLeft;
  dragStartScrollTop = preview.scrollTop;
  preview.classList.add('dragging');
  previewBody.setPointerCapture(event.pointerId);
  event.preventDefault();
}

/**
 * Updates crop drawing, zoom selection, or panning while the pointer moves over the preview.
 *
 * @param {PointerEvent} event Pointer event originating from the preview body.
 */
function handlePreviewPointerMove(event) {
  if (cropInteractionPointerId !== null && cropInteractionPointerId === event.pointerId) {
    updateCropInteraction(event.clientX, event.clientY);
    event.preventDefault();
    return;
  }

  if (isSelectingZoomArea && selectionPointerId === event.pointerId) {
    drawSelectionBox(selectionStartClientX, selectionStartClientY, event.clientX, event.clientY);
    event.preventDefault();
    return;
  }

  if (!isDragging || !preview) {
    return;
  }

  const deltaX = event.clientX - dragStartX;
  const deltaY = event.clientY - dragStartY;
  preview.scrollLeft = dragStartScrollLeft - deltaX;
  preview.scrollTop = dragStartScrollTop - deltaY;
}

/**
 * Finalizes preview interactions on pointer release.
 *
 * @param {PointerEvent} event Pointer event originating from the preview body.
 */
function handlePreviewPointerUp(event) {
  if (cropInteractionPointerId !== null && cropInteractionPointerId === event.pointerId) {
    endCropInteraction();
    return;
  }

  if (isSelectingZoomArea && selectionPointerId === event.pointerId) {
    zoomToSelection(selectionStartClientX, selectionStartClientY, event.clientX, event.clientY);
    finishSelection();
    setSelectionMode(false);
    return;
  }

  endPreviewDrag(event.pointerId);
}

/**
 * Cancels preview interactions when pointer capture is interrupted.
 *
 * @param {PointerEvent} event Pointer event originating from the preview body.
 */
function handlePreviewPointerCancel(event) {
  if (cropInteractionPointerId !== null && cropInteractionPointerId === event.pointerId) {
    endCropInteraction();
    return;
  }

  if (isSelectingZoomArea && selectionPointerId === event.pointerId) {
    finishSelection();
    return;
  }

  endPreviewDrag(event.pointerId);
}

/**
 * Toggles the preview between fit mode and actual size on double click.
 *
 * @param {MouseEvent} event Double-click event.
 */
function handlePreviewDoubleClick(event) {
  if (cropMode) {
    return;
  }

  if (!isDoubleClickOnPreviewImage(event)) {
    return;
  }

  event.preventDefault();
  toggleFitAndActualSize();
}

window.addEventListener('keydown', handlePreviewWheelModifierKeyDown, { passive: true });

window.addEventListener('keyup', handlePreviewWheelModifierKeyUp, { passive: true });

previewBody?.addEventListener('pointerdown', handlePreviewPointerFocus);

previewBody?.addEventListener('pointerdown', handlePreviewPointerDown);

previewBody?.addEventListener('pointermove', handlePreviewPointerMove);

previewBody?.addEventListener('pointerup', handlePreviewPointerUp);

previewBody?.addEventListener('pointercancel', handlePreviewPointerCancel);

previewBody?.addEventListener('dblclick', handlePreviewDoubleClick);

cropSelectionBox?.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !cropMode) {
    return;
  }

  const targetHandle = event.target instanceof Element
    ? event.target.getAttribute('data-crop-handle') || ''
    : '';
  if (!targetHandle && isFullImageCrop(cropDraftBounds)) {
    // A full-image box cannot move, so the drag draws a new one.
    beginCropDrawInteraction(event);
    return;
  }

  beginCropBoxInteraction(event, targetHandle);
});

cropSelectionBox?.addEventListener('wheel', handleCropBoxWheel, { passive: false });
