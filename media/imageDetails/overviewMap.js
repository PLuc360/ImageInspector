/**
 * Overview map of the info overlay.
 */

/**
 * Copies the current preview image source to the overview map image element.
 */
function syncOverviewMapSource() {
  if (!overviewMapImage || !image) {
    return;
  }

  const currentSource = image.getAttribute('src');
  if (!currentSource) {
    return;
  }

  overviewMapImage.setAttribute('src', currentSource);
}

/**
 * Hides the overview map viewport indicator.
 */
function hideOverviewMapViewport() {
  if (!overviewMapViewport) {
    return;
  }

  overviewMapViewport.classList.add('is-hidden');
  overviewMapViewport.style.display = 'none';
}

/**
 * Computes the content rectangle of the overview map image using object-fit: contain logic.
 *
 * @returns {{ left: number, top: number, width: number, height: number } | null}
 *   Rectangle in element-local coordinates, or null when dimensions are unavailable.
 */
function getOverviewMapContentRect() {
  if (!overviewMapImage) {
    return null;
  }

  const elementWidth = overviewMapImage.clientWidth;
  const elementHeight = overviewMapImage.clientHeight;
  if (elementWidth <= 0 || elementHeight <= 0) {
    return null;
  }

  const naturalWidth = overviewMapImage.naturalWidth;
  const naturalHeight = overviewMapImage.naturalHeight;
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return {
      left: overviewMapImage.offsetLeft,
      top: overviewMapImage.offsetTop,
      width: elementWidth,
      height: elementHeight
    };
  }

  // Mirror object-fit: contain to get the actual painted image rect inside the element box.
  const scale = Math.min(elementWidth / naturalWidth, elementHeight / naturalHeight);
  const contentWidth = naturalWidth * scale;
  const contentHeight = naturalHeight * scale;
  const contentOffsetX = (elementWidth - contentWidth) / 2;
  const contentOffsetY = (elementHeight - contentHeight) / 2;

  return {
    left: overviewMapImage.offsetLeft + contentOffsetX,
    top: overviewMapImage.offsetTop + contentOffsetY,
    width: contentWidth,
    height: contentHeight
  };
}

/**
 * Repositions and resizes the overview map viewport indicator to reflect the current
 * visible portion of the preview.
 */
function updateOverviewMapViewport() {
  if (!overviewMapImage || !overviewMapViewport || !image || !preview) {
    return;
  }

  const mapContentRect = getOverviewMapContentRect();
  const imageRect = image.getBoundingClientRect();
  const previewRect = preview.getBoundingClientRect();

  if (!mapContentRect || imageRect.width <= 0 || imageRect.height <= 0) {
    hideOverviewMapViewport();
    return;
  }

  const visibleLeftClient = Math.max(previewRect.left, imageRect.left);
  const visibleTopClient = Math.max(previewRect.top, imageRect.top);
  const visibleRightClient = Math.min(previewRect.right, imageRect.right);
  const visibleBottomClient = Math.min(previewRect.bottom, imageRect.bottom);

  const visibleWidth = Math.max(0, visibleRightClient - visibleLeftClient);
  const visibleHeight = Math.max(0, visibleBottomClient - visibleTopClient);

  if (visibleWidth <= 0 || visibleHeight <= 0) {
    hideOverviewMapViewport();
    return;
  }

  const visibleLeftInImage = visibleLeftClient - imageRect.left;
  const visibleTopInImage = visibleTopClient - imageRect.top;
  const normalizedLeft = clamp(visibleLeftInImage / imageRect.width, 0, 1);
  const normalizedTop = clamp(visibleTopInImage / imageRect.height, 0, 1);
  const normalizedWidth = clamp(visibleWidth / imageRect.width, 0, 1);
  const normalizedHeight = clamp(visibleHeight / imageRect.height, 0, 1);

  overviewMapViewport.classList.remove('is-hidden');
  overviewMapViewport.style.display = 'block';
  overviewMapViewport.style.left = `${String(mapContentRect.left + normalizedLeft * mapContentRect.width)}px`;
  overviewMapViewport.style.top = `${String(mapContentRect.top + normalizedTop * mapContentRect.height)}px`;
  overviewMapViewport.style.width = `${String(Math.max(1, normalizedWidth * mapContentRect.width))}px`;
  overviewMapViewport.style.height = `${String(Math.max(1, normalizedHeight * mapContentRect.height))}px`;
}

/**
 * Schedules an overview map viewport update on the next animation frame, coalescing
 * multiple calls within the same frame.
 */
function requestOverviewMapViewportUpdate() {
  if (overviewMapViewportFrameId !== null) {
    return;
  }

  overviewMapViewportFrameId = requestAnimationFrame(() => {
    overviewMapViewportFrameId = null;
    updateOverviewMapViewport();
  });
}

/**
 * Scrolls the preview so that the point clicked on the overview map is centered in the viewport.
 *
 * @param {number} clientX Pointer X position in viewport coordinates.
 * @param {number} clientY Pointer Y position in viewport coordinates.
 */
function centerPreviewFromOverviewPointer(clientX, clientY) {
  if (!overviewMapImage || !image || !preview) {
    return;
  }

  const mapContainer = overviewMapImage.parentElement;
  const mapContainerRect = mapContainer?.getBoundingClientRect();
  const mapContentRect = getOverviewMapContentRect();
  if (!mapContainerRect || !mapContentRect || mapContentRect.width <= 0 || mapContentRect.height <= 0) {
    return;
  }

  const imageRect = image.getBoundingClientRect();
  const previewRect = preview.getBoundingClientRect();
  if (imageRect.width <= 0 || imageRect.height <= 0) {
    return;
  }

  const contentClientLeft = mapContainerRect.left + mapContentRect.left;
  const contentClientTop = mapContainerRect.top + mapContentRect.top;
  const normalizedX = clamp((clientX - contentClientLeft) / mapContentRect.width, 0, 1);
  const normalizedY = clamp((clientY - contentClientTop) / mapContentRect.height, 0, 1);

  const targetClientX = imageRect.left + normalizedX * imageRect.width;
  const targetClientY = imageRect.top + normalizedY * imageRect.height;
  const previewCenterX = previewRect.left + preview.clientWidth / 2;
  const previewCenterY = previewRect.top + preview.clientHeight / 2;

  preview.scrollLeft += targetClientX - previewCenterX;
  preview.scrollTop += targetClientY - previewCenterY;
  requestOverviewMapViewportUpdate();
}

/**
 * Ends an overview map drag interaction, releasing pointer capture.
 *
 * @param {number} pointerId The pointer ID to release.
 */
function endOverviewMapDrag(pointerId) {
  if (!overviewMapImage || overviewMapDragPointerId !== pointerId) {
    return;
  }

  if (overviewMapImage.hasPointerCapture(pointerId)) {
    overviewMapImage.releasePointerCapture(pointerId);
  }

  isDraggingOverviewMap = false;
  overviewMapDragPointerId = null;
}
