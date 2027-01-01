/**
 * Mouse interactions with the preview.
 */

const MIDDLE_BUTTON = 1;

/**
 * Zooms around the pointer with Ctrl/Cmd + wheel, or with a pinch, which browsers report the same way.
 *
 * @param {WheelEvent} event Wheel event from the preview area.
 */
function handlePreviewWheelZoom(event) {
  if (!event.ctrlKey && !event.metaKey) {
    return;
  }

  if (event.cancelable) {
    event.preventDefault();
  }
  if (event.deltaY === 0 || isDragging || cropInteractionPointerId !== null) {
    return;
  }

  // Touchpads send many small movements, a mouse wheel notch is limited to one zoom step.
  const factor = clamp(Math.exp(-event.deltaY / 100), 1 / ZOOM_STEP_FACTOR, ZOOM_STEP_FACTOR);
  zoomBy(factor, { x: event.clientX, y: event.clientY });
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
 * Starts moving the image with the pointer, when it is larger than the view.
 *
 * @param {PointerEvent} event Pointer event that begins the movement.
 */
function startPreviewPan(event) {
  updatePanAvailability(false);
  if (!preview.classList.contains('pan-enabled')) {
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
 * Gives focus back to the window when the preview receives a pointer press.
 */
function handlePreviewPointerFocus() {
  window.focus();
}

/**
 * Starts crop drawing, zoom selection, or panning when the preview is pressed. The middle button always pans.
 *
 * @param {PointerEvent} event Pointer event originating from the preview body.
 */
function handlePreviewPointerDown(event) {
  if (preview && event.button === MIDDLE_BUTTON) {
    startPreviewPan(event);
    return;
  }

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

  startPreviewPan(event);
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
 * Toggles the preview between fit mode and actual size on double click, around the pointer.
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
  toggleFitAndActualSize({ x: event.clientX, y: event.clientY });
}

// Always active: a pinch or an unfocused page gives no key event announcing the zoom.
preview?.addEventListener('wheel', handlePreviewWheelZoom, { passive: false });

previewContainer?.addEventListener('mousedown', (event) => {
  if (event.button === MIDDLE_BUTTON) {
    // Prevents the browser auto-scroll.
    event.preventDefault();
  }
});

previewBody?.addEventListener('pointerdown', handlePreviewPointerFocus);

previewBody?.addEventListener('pointerdown', handlePreviewPointerDown);

previewBody?.addEventListener('pointermove', handlePreviewPointerMove);

previewBody?.addEventListener('pointerup', handlePreviewPointerUp);

previewBody?.addEventListener('pointercancel', handlePreviewPointerCancel);

previewBody?.addEventListener('dblclick', handlePreviewDoubleClick);

cropSelectionBox?.addEventListener('pointerdown', (event) => {
  if (event.button === MIDDLE_BUTTON) {
    startPreviewPan(event);
    return;
  }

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
