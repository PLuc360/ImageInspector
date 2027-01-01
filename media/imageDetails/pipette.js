/**
 * Color picker and its magnifier.
 */

/**
 * Returns the 2D canvas context for the pipette buffer canvas, creating it if necessary.
 *
 * @returns {CanvasRenderingContext2D | null} The buffer context, or null when unavailable.
 */
function ensurePipetteBufferContext() {
  if (!pipetteCanvas) {
    return null;
  }

  if (!pipetteImageCtx) {
    pipetteImageCtx = pipetteCanvas.getContext('2d');
  }

  return pipetteImageCtx;
}

/**
 * Redraws the current preview image into the off-screen pipette buffer canvas.
 */
function refreshPipetteImageBuffer() {
  if (!image || !pipetteCanvas) {
    return;
  }

  const bufferContext = ensurePipetteBufferContext();
  if (!bufferContext || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    return;
  }

  pipetteCanvas.width = image.naturalWidth;
  pipetteCanvas.height = image.naturalHeight;
  pipetteCanvas.style.display = 'none';
  bufferContext.clearRect(0, 0, pipetteCanvas.width, pipetteCanvas.height);
  bufferContext.drawImage(image, 0, 0);
}

/**
 * Activates or deactivates the pipette (color-picker) mode.
 *
 * @param {boolean} isEnabled Whether pipette mode should be active.
 */
function setPipetteMode(isEnabled) {
  pipetteMode = isEnabled;
  if (pipetteButton) {
    pipetteButton.classList.toggle('is-active', pipetteMode);
    pipetteButton.setAttribute('aria-pressed', pipetteMode ? 'true' : 'false');
  }
  if (pipetteMode) {
    refreshPipetteImageBuffer();
    setPipetteHoverInfoVisible(true);
    resetPipetteHoverInfo();
  } else {
    hidePipetteColorResult(true);
    lastPipettePointer = null;
    setPipetteHoverInfoVisible(false);
    resetPipetteHoverInfo();
  }
  updatePipetteLoupe();
}

/**
 * Formats red, green and blue channel values (0–255) to a CSS hex color string.
 *
 * @param {number} red Red channel value (0–255).
 * @param {number} green Green channel value (0–255).
 * @param {number} blue Blue channel value (0–255).
 * @returns {string} Hex color string, e.g. '#ff8040'.
 */
function formatHexColor(red, green, blue) {
  return '#' + [red, green, blue].map((value) => value.toString(16).padStart(2, '0')).join('');
}

/**
 * Formats a color in the format chosen by the user.
 *
 * @param {number} red Red channel value (0–255).
 * @param {number} green Green channel value (0–255).
 * @param {number} blue Blue channel value (0–255).
 * @returns {string} CSS color, e.g. '#ff8040', 'rgb(255, 128, 64)' or 'hsl(20, 100%, 63%)'.
 */
function formatPickedColor(red, green, blue) {
  const format = pipetteColorFormatSelect?.value;
  if (format === 'rgb') {
    return `rgb(${String(red)}, ${String(green)}, ${String(blue)})`;
  }
  if (format !== 'hsl') {
    return formatHexColor(red, green, blue);
  }

  const max = Math.max(red, green, blue) / 255;
  const min = Math.min(red, green, blue) / 255;
  const range = max - min;
  const lightness = (max + min) / 2;
  const saturation = range === 0 ? 0 : range / (1 - Math.abs(2 * lightness - 1));
  let hue = 0;
  if (range > 0) {
    const [r, g, b] = [red / 255, green / 255, blue / 255];
    hue = max === r ? (g - b) / range : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  }
  const degrees = Math.round(hue * 60 + 360) % 360;
  return `hsl(${String(degrees)}, ${String(Math.round(saturation * 100))}%, ${String(Math.round(lightness * 100))}%)`;
}

/**
 * Shows or hides the pipette hover info panel.
 *
 * @param {boolean} isVisible Whether the panel should be visible.
 */
function setPipetteHoverInfoVisible(isVisible) {
  if (!pipetteHoverInfo) {
    return;
  }

  pipetteHoverInfo.classList.toggle('is-hidden', !isVisible);
}

/**
 * Resets the pipette hover position, color text and swatch to their empty state.
 */
function resetPipetteHoverInfo() {
  if (pipetteHoverPosition) {
    pipetteHoverPosition.textContent = '—';
  }

  if (pipetteHoverColor) {
    pipetteHoverColor.textContent = '—';
  }

  if (pipetteHoverSwatch) {
    pipetteHoverSwatch.classList.add('pipette-hover-swatch-transparent');
  }
}

/**
 * Updates the pipette hover info panel with the pixel position and color under the pointer.
 *
 * @param {number} x Pixel X coordinate in image space.
 * @param {number} y Pixel Y coordinate in image space.
 * @param {Uint8ClampedArray} pixelData RGBA pixel data array from getImageData.
 */
function updatePipetteHoverInfo(x, y, pixelData) {
  if (!pipetteHoverPosition || !pipetteHoverColor || !pipetteHoverSwatch) {
    return;
  }

  const hexColor = formatHexColor(pixelData[0], pixelData[1], pixelData[2]);
  pipetteHoverPosition.textContent = `${String(x)}, ${String(y)}`;
  pipetteHoverColor.textContent = formatPickedColor(pixelData[0], pixelData[1], pixelData[2]);
  pipetteHoverSwatch.classList.remove('pipette-hover-swatch-transparent');
  pipetteHoverSwatch.style.background = hexColor;
}

/**
 * Cancels any pending fade/hide timeouts for the pipette color result bubble.
 */
function clearPipetteColorResultTimers() {
  if (pipetteResultFadeTimeoutId !== null) {
    clearTimeout(pipetteResultFadeTimeoutId);
    pipetteResultFadeTimeoutId = null;
  }

  if (pipetteResultHideTimeoutId !== null) {
    clearTimeout(pipetteResultHideTimeoutId);
    pipetteResultHideTimeoutId = null;
  }
}

/**
 * Hides the pipette color result bubble, optionally with an immediate (no-fade) removal.
 *
 * @param {boolean} [immediate=false] When true, hides instantly without fade animation.
 */
function hidePipetteColorResult(immediate = false) {
  if (!pipetteColorResult) {
    return;
  }

  clearPipetteColorResultTimers();
  if (immediate) {
    pipetteColorResult.classList.add('is-opacity-0');
    pipetteColorResult.classList.add('is-hidden');
    return;
  }

  pipetteColorResult.classList.add('is-opacity-0');
  pipetteResultHideTimeoutId = window.setTimeout(() => {
    if (!pipetteColorResult) {
      return;
    }
    pipetteColorResult.classList.add('is-hidden');
    pipetteResultHideTimeoutId = null;
  }, PIPETTE_RESULT_FADE_DURATION_MS);
}

/**
 * Interpolates logarithmically between two zoom values based on the current image zoom.
 *
 * @param {number} value Current image zoom level.
 * @param {number} fromValue Input zoom at the lower bound.
 * @param {number} fromZoom Output zoom at the lower bound.
 * @param {number} toValue Input zoom at the upper bound.
 * @param {number} toZoom Output zoom at the upper bound.
 * @returns {number} Interpolated zoom value.
 */
function interpolateLogarithmic(value, fromValue, fromZoom, toValue, toZoom) {
  const safeValue = Math.max(0.0001, value);
  const fromLog = Math.log(fromValue);
  const toLog = Math.log(toValue);
  const currentLog = Math.log(safeValue);
  const progress = (currentLog - fromLog) / (toLog - fromLog);
  return fromZoom + (toZoom - fromZoom) * progress;
}

/**
 * Computes the loupe magnification factor that should be used at the given image display zoom.
 *
 * @param {number} displayedZoom Current rendered zoom (rendered px / natural px).
 * @returns {number} Loupe relative zoom factor.
 */
function getDynamicLoupeZoom(displayedZoom) {
  const normalizedImageZoom = clamp(displayedZoom, MIN_ZOOM, MAX_ZOOM);
  return interpolateLogarithmic(
    normalizedImageZoom,
    MIN_ZOOM,
    loupeZoomAtMinImageZoom,
    MAX_ZOOM,
    loupeZoomAtMaxImageZoom
  );
}

/**
 * Returns the image pixel under a screen position.
 *
 * @param {number} clientX Pointer X position in viewport coordinates.
 * @param {number} clientY Pointer Y position in viewport coordinates.
 * @returns {{ x: number; y: number } | null} Pixel position, or null outside the main image, the only one that can be read.
 */
function getPipettePixel(clientX, clientY) {
  const imageRect = image.getBoundingClientRect();
  const isInsideImage = clientX >= imageRect.left
    && clientX < Math.min(imageRect.right, getMainPaneRect().right)
    && clientY >= imageRect.top
    && clientY < imageRect.bottom;
  if (!isInsideImage) {
    return null;
  }

  return {
    x: clamp(Math.floor(((clientX - imageRect.left) / imageRect.width) * image.naturalWidth), 0, image.naturalWidth - 1),
    y: clamp(Math.floor(((clientY - imageRect.top) / imageRect.height) * image.naturalHeight), 0, image.naturalHeight - 1)
  };
}

/**
 * Computes the size of the loupe and of each image pixel inside it.
 *
 * The loupe grows when needed to keep enough pixels around the center one.
 *
 * @param {number} displayedZoom Current rendered zoom (rendered px / natural px).
 * @returns {{ size: number; cellSize: number } | null} Sizes in CSS pixels, or null when the image pixels are already as large as in the loupe.
 */
function getLoupeLayout(displayedZoom) {
  const relativeZoom = clamp(getDynamicLoupeZoom(displayedZoom), loupeDynamicZoomMin, loupeDynamicZoomMax);
  const cellSize = Math.min(
    Math.max(loupeDiameter / loupeVirtualResolution, displayedZoom * relativeZoom),
    LOUPE_MAX_SIZE_PX / LOUPE_MIN_PIXEL_COUNT
  );
  if (cellSize < displayedZoom * LOUPE_MIN_MAGNIFICATION) {
    return null;
  }

  return { size: Math.max(loupeDiameter, cellSize * LOUPE_MIN_PIXEL_COUNT), cellSize };
}

/**
 * Resizes the loupe canvas to the screen resolution and moves it.
 *
 * @param {number} left Left position in viewport coordinates.
 * @param {number} top Top position in viewport coordinates.
 * @param {number} size Width and height in CSS pixels.
 * @returns {CanvasRenderingContext2D} Cleared context, in screen pixels.
 */
function prepareLoupeCanvas(left, top, size) {
  pipetteZoomLoupe.width = pipetteZoomLoupe.height = Math.max(1, Math.round(size * window.devicePixelRatio));
  pipetteZoomLoupe.style.width = pipetteZoomLoupe.style.height = `${String(size)}px`;
  pipetteZoomLoupe.style.left = `${String(left)}px`;
  pipetteZoomLoupe.style.top = `${String(top)}px`;
  return pipetteZoomLoupe.getContext('2d');
}

/**
 * Draws a square frame visible on any color.
 *
 * @param {CanvasRenderingContext2D} context Loupe context.
 * @param {number} start Left and top position of the framed area.
 * @param {number} size Size of the framed area.
 */
function drawPixelFrame(context, start, size) {
  const lineWidth = Math.max(1, Math.round(window.devicePixelRatio));
  context.lineWidth = lineWidth;
  for (const [color, inset] of [['#000', lineWidth / 2], ['#fff', lineWidth * 1.5]]) {
    context.strokeStyle = color;
    context.strokeRect(start + inset, start + inset, Math.max(0, size - inset * 2), Math.max(0, size - inset * 2));
  }
}

/**
 * Draws the image pixels around the hovered one in a round loupe centered on the pointer.
 *
 * @param {{ x: number; y: number }} pixel Hovered image pixel.
 * @param {{ size: number; cellSize: number }} layout Loupe sizes in CSS pixels.
 */
function drawLoupe(pixel, layout) {
  const context = prepareLoupeCanvas(
    lastPipettePointer.x - layout.size / 2,
    lastPipettePointer.y - layout.size / 2,
    layout.size
  );
  const size = pipetteZoomLoupe.width;
  const ratio = window.devicePixelRatio;
  // Whole screen pixels give every image pixel the same size.
  const cellSize = Math.max(1, Math.round(layout.cellSize * ratio));
  const sideCount = Math.ceil((size / cellSize - 1) / 2);
  const centerStart = Math.round((size - cellSize) / 2);
  const gridStart = centerStart - sideCount * cellSize;
  const pixelCount = sideCount * 2 + 1;

  context.save();
  context.beginPath();
  context.arc(size / 2, size / 2, size / 2 - ratio, 0, Math.PI * 2);
  context.clip();
  // Shown outside the image and behind transparent pixels, instead of the page.
  context.fillStyle = '#777';
  context.fillRect(0, 0, size, size);
  context.imageSmoothingEnabled = false;
  context.drawImage(
    pipetteCanvas,
    pixel.x - sideCount, pixel.y - sideCount, pixelCount, pixelCount,
    gridStart, gridStart, pixelCount * cellSize, pixelCount * cellSize
  );

  if (layout.cellSize >= LOUPE_GRID_MIN_CELL_PX) {
    context.fillStyle = 'rgba(128, 128, 128, 0.4)';
    for (let position = gridStart; position < size; position += cellSize) {
      context.fillRect(position, 0, 1, size);
      context.fillRect(0, position, size, 1);
    }
  }

  // Around the pixel rather than over it, so that its color stays visible.
  const frameWidth = Math.max(1, Math.round(ratio)) * 2;
  drawPixelFrame(context, centerStart - frameWidth, cellSize + frameWidth * 2);
  context.restore();

  context.beginPath();
  context.arc(size / 2, size / 2, size / 2 - ratio, 0, Math.PI * 2);
  context.lineWidth = 2 * ratio;
  context.strokeStyle = '#fff';
  context.stroke();
}

/**
 * Frames the hovered pixel directly on the image, when it is too large for the loupe to help.
 *
 * @param {{ x: number; y: number }} pixel Hovered image pixel.
 * @param {number} displayedZoom Current rendered zoom (rendered px / natural px).
 */
function drawHoveredPixelFrame(pixel, displayedZoom) {
  const imageRect = image.getBoundingClientRect();
  const context = prepareLoupeCanvas(
    imageRect.left + pixel.x * displayedZoom,
    imageRect.top + pixel.y * displayedZoom,
    displayedZoom
  );
  drawPixelFrame(context, 0, pipetteZoomLoupe.width);
}

/**
 * Updates the loupe, the cursor and the pixel information for the last pointer position.
 */
function updatePipetteLoupe() {
  const pixel = pipetteMode && lastPipettePointer && image && pipetteCanvas && pipetteZoomLoupe
    ? getPipettePixel(lastPipettePointer.x, lastPipettePointer.y)
    : null;
  const displayedZoom = getDisplayedZoom();
  const layout = pixel ? getLoupeLayout(displayedZoom) : null;
  pipetteZoomLoupe?.classList.toggle('is-visible', pixel !== null);
  if (pipetteZoomLoupe) {
    // The shadow would darken the pixel framed on the image.
    pipetteZoomLoupe.style.filter = layout ? '' : 'none';
  }
  // The loupe replaces the cursor.
  previewBody?.classList.toggle('is-none', layout !== null);
  previewBody?.classList.toggle('is-crosshair', pipetteMode && layout === null);

  const bufferContext = pixel ? ensurePipetteBufferContext() : null;
  if (!bufferContext) {
    resetPipetteHoverInfo();
    return;
  }

  updatePipetteHoverInfo(pixel.x, pixel.y, bufferContext.getImageData(pixel.x, pixel.y, 1, 1).data);
  if (layout) {
    drawLoupe(pixel, layout);
  } else {
    drawHoveredPixelFrame(pixel, displayedZoom);
  }
}

/**
 * Updates the loupe on the next frame, after the image moved or was resized under the pointer.
 */
function requestPipetteLoupeUpdate() {
  if (!pipetteMode || !lastPipettePointer || pipetteLoupeFrameId !== null) {
    return;
  }

  pipetteLoupeFrameId = requestAnimationFrame(() => {
    pipetteLoupeFrameId = null;
    updatePipetteLoupe();
  });
}

previewBody?.addEventListener('pointermove', (event) => {
  if (pipetteMode) {
    lastPipettePointer = { x: event.clientX, y: event.clientY };
    updatePipetteLoupe();
  }
});

// Hide the loupe when the pointer leaves the preview area.
previewBody?.addEventListener('pointerleave', () => {
  if (pipetteMode) {
    lastPipettePointer = null;
    updatePipetteLoupe();
  }
});

// Toggle pipette mode from the toolbar button.
pipetteButton?.addEventListener('click', (event) => {
  stopEvent(event);
  setPipetteMode(!pipetteMode);
});

// Pick a pixel color on click and copy it to the clipboard.
previewBody?.addEventListener('click', (event) => {
  if (!pipetteMode || !pipetteCanvas || !image) return;
  const bufferContext = ensurePipetteBufferContext();
  if (!bufferContext) {
    return;
  }

  const position = getPipettePixel(event.clientX, event.clientY);
  if (!position) {
    return;
  }

  const pixel = bufferContext.getImageData(position.x, position.y, 1, 1).data;
  const hex = formatHexColor(pixel[0], pixel[1], pixel[2]);
  const pickedColor = formatPickedColor(pixel[0], pixel[1], pixel[2]);
  // Copy to clipboard.
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(pickedColor).catch(() => {});
  } else {
    // Fallback for older browsers using a hidden textarea.
    const textarea = document.createElement('textarea');
    textarea.value = pickedColor;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    try { document.execCommand('copy'); } catch {}
    document.body.removeChild(textarea);
  }
  // Display copied color feedback near the cursor.
  if (pipetteColorResult) {
    clearPipetteColorResultTimers();
    pipetteColorResult.classList.remove('is-hidden', 'is-opacity-0');
    pipetteColorResult.style.display = 'block';
    pipetteColorResult.style.opacity = '1';
    // Place the bubble to the right of the loupe.
    const offset = Math.max(24, getLoupeLayout(getDisplayedZoom())?.size / 2 || 0);
    pipetteColorResult.style.left = (event.clientX + offset) + 'px';
    pipetteColorResult.style.top = (event.clientY - 24) + 'px';
    pipetteColorResult.textContent = '';

    const colorSwatch = document.createElement('span');
    colorSwatch.className = 'pipette-color-result-swatch';
    colorSwatch.style.background = hex;
    pipetteColorResult.appendChild(colorSwatch);

    const copiedLabel = document.createElement('span');
    copiedLabel.className = 'pipette-color-result-label';
    copiedLabel.textContent = `${pickedColor} `;
    const copiedSuffix = document.createElement('small');
    copiedSuffix.textContent = '(copied)';
    copiedLabel.appendChild(copiedSuffix);
    pipetteColorResult.appendChild(copiedLabel);

    pipetteColorResult.style.background = '#fff';
    pipetteColorResult.style.color = '#000';
    pipetteColorResult.style.border = '1px solid #ccc';
    pipetteColorResult.style.padding = '4px 8px';
    pipetteColorResult.style.borderRadius = '4px';
    pipetteColorResult.style.position = 'fixed';
    pipetteColorResult.style.zIndex = 30;
    pipetteColorResult.style.boxShadow = '0 2px 8px #0002';
    pipetteColorResult.style.fontSize = '13px';
    pipetteColorResult.style.pointerEvents = 'none';

    pipetteResultFadeTimeoutId = window.setTimeout(() => {
      hidePipetteColorResult();
      pipetteResultFadeTimeoutId = null;
    }, PIPETTE_RESULT_VISIBLE_DURATION_MS);
  }
});
