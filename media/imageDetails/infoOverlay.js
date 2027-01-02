/**
 * Movable image information overlay.
 */

/**
 * Shows or hides the info overlay panel and persists the choice in localStorage.
 *
 * @param {boolean} isVisible Whether the overlay should be visible.
 */
function setInfoOverlayVisible(isVisible) {
  if (!infoOverlay) {
    return;
  }

  infoOverlay.classList.toggle('is-hidden', !isVisible);
  if (infoToggleButton) {
    infoToggleButton.classList.toggle('is-active', isVisible);
    infoToggleButton.setAttribute('aria-pressed', isVisible ? 'true' : 'false');
  }
  if (isVisible) {
    requestAnimationFrame(() => {
      initializeInfoOverlayPosition();
      requestOverviewMapViewportUpdate();
    });
  }
  try {
    localStorage.setItem(INFO_OVERLAY_STORAGE_KEY, isVisible ? '1' : '0');
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Reads the stored info overlay visibility from localStorage and applies it.
 */
function initializeInfoOverlayVisibility() {
  let isVisible = false;

  try {
    const storedValue = localStorage.getItem(INFO_OVERLAY_STORAGE_KEY);
    if (storedValue === '1') {
      isVisible = true;
    }
  } catch {
    // Keep default hidden state.
  }

  setInfoOverlayVisible(isVisible);
}

/**
 * Persists the current info overlay position (left, top) to localStorage.
 */
function saveInfoOverlayPosition() {
  if (!infoOverlay) {
    return;
  }

  const left = Number.parseFloat(infoOverlay.style.left || '');
  const top = Number.parseFloat(infoOverlay.style.top || '');

  if (!Number.isFinite(left) || !Number.isFinite(top)) {
    return;
  }

  try {
    localStorage.setItem(
      INFO_OVERLAY_POSITION_STORAGE_KEY,
      JSON.stringify({ left: Math.round(left), top: Math.round(top) })
    );
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Clamps overlay left/top values so the overlay remains fully within the preview container.
 *
 * @param {number} left Candidate left offset in pixels.
 * @param {number} top Candidate top offset in pixels.
 * @returns {{ left: number, top: number }} Clamped position.
 */
function clampOverlayPosition(left, top) {
  if (!previewContainer || !infoOverlay) {
    return { left: 0, top: 0 };
  }

  const maxLeft = Math.max(0, previewContainer.clientWidth - infoOverlay.offsetWidth);
  const maxTop = Math.max(0, previewContainer.clientHeight - infoOverlay.offsetHeight);

  return {
    left: Math.round(clamp(left, 0, maxLeft)),
    top: Math.round(clamp(top, 0, maxTop))
  };
}

/**
 * Sets the info overlay left/top CSS position after clamping to the container bounds.
 *
 * @param {number} left Target left offset in pixels.
 * @param {number} top Target top offset in pixels.
 */
function applyInfoOverlayPosition(left, top) {
  if (!infoOverlay) {
    return;
  }

  const clamped = clampOverlayPosition(left, top);
  infoOverlay.style.left = `${String(clamped.left)}px`;
  infoOverlay.style.top = `${String(clamped.top)}px`;
  infoOverlay.style.right = 'auto';
}

/**
 * Reads the stored overlay position from localStorage and applies it, or places the overlay
 * near the top-right corner of the preview when no stored position exists.
 */
function initializeInfoOverlayPosition() {
  if (!infoOverlay) {
    return;
  }

  let left = 0;
  let top = 0;

  try {
    const raw = localStorage.getItem(INFO_OVERLAY_POSITION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.left === 'number') {
        left = parsed.left;
      }
      if (typeof parsed?.top === 'number') {
        top = parsed.top;
      }
    } else if (previewContainer) {
      const margin = 18;
      left = Math.max(0, previewContainer.clientWidth - infoOverlay.offsetWidth - margin);
      top = margin;
    }
  } catch {
    // Keep defaults.
  }

  applyInfoOverlayPosition(left, top);
}

/**
 * Moves the info overlay to follow the pointer during a drag interaction.
 *
 * @param {number} clientX Pointer X position in viewport coordinates.
 * @param {number} clientY Pointer Y position in viewport coordinates.
 */
function moveOverlayFromPointer(clientX, clientY) {
  if (!previewContainer || !infoOverlay) {
    return;
  }

  const previewRect = previewContainer.getBoundingClientRect();
  const overlayWidth = infoOverlay.offsetWidth;
  const overlayHeight = infoOverlay.offsetHeight;

  const rawLeft = clientX - previewRect.left - overlayPointerOffsetX;
  const rawTop = clientY - previewRect.top - overlayPointerOffsetY;

  const maxLeft = Math.max(0, previewContainer.clientWidth - overlayWidth);
  const maxTop = Math.max(0, previewContainer.clientHeight - overlayHeight);

  const nextLeft = clamp(rawLeft, 0, maxLeft);
  const nextTop = clamp(rawTop, 0, maxTop);

  infoOverlay.style.left = `${String(Math.round(nextLeft))}px`;
  infoOverlay.style.top = `${String(Math.round(nextTop))}px`;
}

/**
 * Ends the info overlay drag interaction, releases pointer capture and saves the position.
 */
function endOverlayDrag() {
  if (!infoOverlayHandle) {
    return;
  }

  if (overlayDragPointerId !== null && infoOverlayHandle.hasPointerCapture(overlayDragPointerId)) {
    infoOverlayHandle.releasePointerCapture(overlayDragPointerId);
  }

  overlayDragPointerId = null;
  isDraggingOverlay = false;
  saveInfoOverlayPosition();
}

/**
 * Handles pointer movement for active crop and overlay drag interactions.
 *
 * @param {PointerEvent} event Window-level pointer event.
 */
function handleWindowPointerMove(event) {
  if (cropInteractionPointerId !== null && cropInteractionPointerId === event.pointerId) {
    updateCropInteraction(event.clientX, event.clientY);
    return;
  }

  if (!isDraggingOverlay || overlayDragPointerId !== event.pointerId) {
    return;
  }

  moveOverlayFromPointer(event.clientX, event.clientY);
}

/**
 * Handles pointer release or cancellation for active crop and overlay drag interactions.
 *
 * @param {PointerEvent} event Window-level pointer event.
 */
function handleWindowPointerRelease(event) {
  if (cropInteractionPointerId !== null && cropInteractionPointerId === event.pointerId) {
    endCropInteraction();
    return;
  }

  if (!isDraggingOverlay || overlayDragPointerId !== event.pointerId) {
    return;
  }

  endOverlayDrag();
}

/**
 * Clears transient pointer-driven states when the window loses focus.
 */
function handleWindowBlur() {
  if (cropInteractionPointerId !== null) {
    endCropInteraction();
  }

  if (isDraggingOverlay) {
    endOverlayDrag();
  }

  if (isDraggingCompareDivider) {
    endCompareDividerDrag();
  }

  // The key release is not received.
  setOtherImageShown(false);
}
