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
    if (previewBody) {
      previewBody.classList.add('is-none');
    }
    if (pipetteZoomLoupe) {
      pipetteZoomLoupe.classList.remove('is-hidden');
      pipetteZoomLoupe.classList.add('is-visible');
    }
    setPipetteHoverInfoVisible(true);
    resetPipetteHoverInfo();
  } else {
    if (previewBody) {
      previewBody.classList.remove('is-none');
    }
    hidePipetteColorResult(true);
    if (pipetteZoomLoupe) {
      pipetteZoomLoupe.classList.add('is-hidden');
      pipetteZoomLoupe.classList.remove('is-visible');
    }
    setPipetteHoverInfoVisible(false);
    resetPipetteHoverInfo();
  }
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
 * Positions the loupe canvas element so that it is centered on the given client coordinates.
 *
 * @param {number} clientX Pointer X position in viewport coordinates.
 * @param {number} clientY Pointer Y position in viewport coordinates.
 */
function positionLoupeAtPointer(clientX, clientY) {
  if (!pipetteZoomLoupe) {
    return;
  }

  pipetteZoomLoupe.style.left = `${String(clientX - pipetteZoomLoupe.width / 2)}px`;
  pipetteZoomLoupe.style.top = `${String(clientY - pipetteZoomLoupe.height / 2)}px`;
}

// Render a local pixel loupe around the cursor when pipette mode is enabled.
previewBody?.addEventListener('pointermove', (event) => {
  if (!pipetteMode || !pipetteCanvas || !image || !pipetteZoomLoupe || !virtualLoupeCtx || !virtualLoupeCanvas) return;
  const pipetteCtx = ensurePipetteBufferContext();
  if (!pipetteCtx) {
    return;
  }

  const imageRect = image.getBoundingClientRect();
  const isPointerInsideImage =
    event.clientX >= imageRect.left &&
    event.clientX < Math.min(imageRect.right, getMainPaneRect().right) &&
    event.clientY >= imageRect.top &&
    event.clientY < imageRect.bottom;

  pipetteZoomLoupe.width = pipetteZoomLoupe.height = loupeDiameter;
  const loupeCtx = pipetteZoomLoupe.getContext('2d', { willReadFrequently: true });

  if (!isPointerInsideImage || imageRect.width <= 0 || imageRect.height <= 0) {
    resetPipetteHoverInfo();
    const center = Math.floor(pipetteZoomLoupe.width / 2) + 0.5;
    loupeCtx.clearRect(0, 0, pipetteZoomLoupe.width, pipetteZoomLoupe.height);
    loupeCtx.strokeStyle = '#f00';
    loupeCtx.lineWidth = 0.5;
    loupeCtx.beginPath();
    loupeCtx.moveTo(center, 0);
    loupeCtx.lineTo(center, pipetteZoomLoupe.height);
    loupeCtx.moveTo(0, center);
    loupeCtx.lineTo(pipetteZoomLoupe.width, center);
    loupeCtx.stroke();
    positionLoupeAtPointer(event.clientX, event.clientY);
    pipetteZoomLoupe.style.display = 'block';
    return;
  }

  pipetteZoomLoupe.style.display = 'block';
  const normalizedX = (event.clientX - imageRect.left) / imageRect.width;
  const normalizedY = (event.clientY - imageRect.top) / imageRect.height;
  const sourcePointerX = clamp(normalizedX * image.naturalWidth, 0, image.naturalWidth);
  const sourcePointerY = clamp(normalizedY * image.naturalHeight, 0, image.naturalHeight);
  const x = clamp(Math.floor(normalizedX * image.naturalWidth), 0, image.naturalWidth - 1);
  const y = clamp(Math.floor(normalizedY * image.naturalHeight), 0, image.naturalHeight - 1);
  const hoveredPixelData = pipetteCtx.getImageData(x, y, 1, 1).data;
  updatePipetteHoverInfo(x, y, hoveredPixelData);
  const displayedZoom = Math.max(0.0001, imageRect.width / image.naturalWidth);
  const loupeRelativeZoom = clamp(getDynamicLoupeZoom(displayedZoom), loupeDynamicZoomMin, loupeDynamicZoomMax);
  const adjustedLoupeZoom = displayedZoom * loupeRelativeZoom;
  const maxSourceSpan = Math.max(1, Math.min(image.naturalWidth, image.naturalHeight));
  const sourceSpan = clamp(loupeDiameter / adjustedLoupeZoom, 1, maxSourceSpan);
  loupeCtx.clearRect(0, 0, pipetteZoomLoupe.width, pipetteZoomLoupe.height);
  // Keep a sub-pixel source window so zoom changes remain continuous.
  const halfSourceSpan = sourceSpan / 2;
  // Keep the loupe anchored to the exact hovered source coordinate.
  const sourceCenterX = sourcePointerX;
  const sourceCenterY = sourcePointerY;
  const sourceLeft = sourceCenterX - halfSourceSpan;
  const sourceTop = sourceCenterY - halfSourceSpan;
  const sourceRight = sourceCenterX + halfSourceSpan;
  const sourceBottom = sourceCenterY + halfSourceSpan;

  const clippedSourceLeft = clamp(sourceLeft, 0, image.naturalWidth);
  const clippedSourceTop = clamp(sourceTop, 0, image.naturalHeight);
  const clippedSourceRight = clamp(sourceRight, 0, image.naturalWidth);
  const clippedSourceBottom = clamp(sourceBottom, 0, image.naturalHeight);

  const clippedSourceWidth = Math.max(0, clippedSourceRight - clippedSourceLeft);
  const clippedSourceHeight = Math.max(0, clippedSourceBottom - clippedSourceTop);

  const destinationLeft = ((clippedSourceLeft - sourceLeft) / sourceSpan) * loupeVirtualResolution;
  const destinationTop = ((clippedSourceTop - sourceTop) / sourceSpan) * loupeVirtualResolution;
  const destinationWidth = (clippedSourceWidth / sourceSpan) * loupeVirtualResolution;
  const destinationHeight = (clippedSourceHeight / sourceSpan) * loupeVirtualResolution;

  virtualLoupeCtx.clearRect(0, 0, loupeVirtualResolution, loupeVirtualResolution);
  virtualLoupeCtx.imageSmoothingEnabled = false;
  if (clippedSourceWidth > 0 && clippedSourceHeight > 0 && destinationWidth > 0 && destinationHeight > 0) {
    virtualLoupeCtx.drawImage(
      pipetteCanvas,
      clippedSourceLeft,
      clippedSourceTop,
      clippedSourceWidth,
      clippedSourceHeight,
      destinationLeft,
      destinationTop,
      destinationWidth,
      destinationHeight
    );
  }

  loupeCtx.imageSmoothingEnabled = false;
  loupeCtx.drawImage(
    virtualLoupeCanvas,
    0,
    0,
    loupeVirtualResolution,
    loupeVirtualResolution,
    0,
    0,
    pipetteZoomLoupe.width,
    pipetteZoomLoupe.height
  );

  const pixelSize = pipetteZoomLoupe.width / loupeVirtualResolution;
  const centerPixelIndex = Math.floor(loupeVirtualResolution / 2);
  const circleRadiusInPixels = loupeVirtualResolution / 2;
  const circleRadiusInCanvas = circleRadiusInPixels * pixelSize;

  // Pixelated circular mask: remove pixels outside the radius.
  for (let row = 0; row < loupeVirtualResolution; row += 1) {
    for (let column = 0; column < loupeVirtualResolution; column += 1) {
      const deltaX = column - centerPixelIndex;
      const deltaY = row - centerPixelIndex;
      const distance = Math.hypot(deltaX, deltaY);

      if (distance > circleRadiusInPixels) {
        loupeCtx.clearRect(column * pixelSize, row * pixelSize, pixelSize, pixelSize);
      }
    }
  }

  // Draw a crosshair at the center.
  loupeCtx.strokeStyle = '#f00';
  loupeCtx.lineWidth = 0.5;
  loupeCtx.beginPath();
  const center = (centerPixelIndex + 0.5) * pixelSize;
  loupeCtx.moveTo(center, center - circleRadiusInCanvas);
  loupeCtx.lineTo(center, center + circleRadiusInCanvas);
  loupeCtx.moveTo(center - circleRadiusInCanvas, center);
  loupeCtx.lineTo(center + circleRadiusInCanvas, center);
  loupeCtx.stroke();
  positionLoupeAtPointer(event.clientX, event.clientY);
});
// Hide the loupe when the pointer leaves the preview area.
previewBody?.addEventListener('pointerleave', () => {
  if (pipetteZoomLoupe) {
    pipetteZoomLoupe.style.display = 'none';
  }
  if (pipetteMode) {
    resetPipetteHoverInfo();
  }
});
previewBody?.addEventListener('pointerenter', () => {
  if (pipetteMode && pipetteZoomLoupe) {
    pipetteZoomLoupe.style.display = 'block';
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
  // Only the main image can be read.
  if (isSideBySideCompareActive() && event.clientX > getMainPaneRect().right) return;
  const bufferContext = ensurePipetteBufferContext();
  if (!bufferContext) {
    return;
  }

  // Compute click coordinates in image space.
  const imageRect = image.getBoundingClientRect();
  const normalizedX = (event.clientX - imageRect.left) / imageRect.width;
  const normalizedY = (event.clientY - imageRect.top) / imageRect.height;
  const x = clamp(Math.floor(normalizedX * image.naturalWidth), 0, image.naturalWidth - 1);
  const y = clamp(Math.floor(normalizedY * image.naturalHeight), 0, image.naturalHeight - 1);
  if (x < 0 || y < 0 || x >= image.naturalWidth || y >= image.naturalHeight) return;
  const pixel = bufferContext.getImageData(x, y, 1, 1).data;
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
    pipetteColorResult.style.left = (event.clientX + 48) + 'px';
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
