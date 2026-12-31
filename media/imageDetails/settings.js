/**
 * Settings received from the page and from the extension.
 */

/**
 * Applies loupe (magnifier) configuration settings and reinitializes the virtual canvas if needed.
 *
 * @param {object} nextSettings Settings object with optional diameter, virtualResolution,
 *   zoomAtMinImageZoom and zoomAtMaxImageZoom properties.
 */
function applyLoupeSettings(nextSettings) {
  const nextDiameter = toClampedInteger(nextSettings?.diameter, 48, 256, DEFAULT_LOUPE_DIAMETER);
  const nextVirtualResolutionCandidate = toClampedInteger(nextSettings?.virtualResolution, 5, 101, DEFAULT_LOUPE_VIRTUAL_RESOLUTION);
  const nextVirtualResolution = nextVirtualResolutionCandidate % 2 === 0
    ? nextVirtualResolutionCandidate - 1
    : nextVirtualResolutionCandidate;
  const nextZoomAtMin = toClampedNumber(nextSettings?.zoomAtMinImageZoom, 0.25, 100, DEFAULT_LOUPE_ZOOM_AT_MIN_IMAGE_ZOOM);
  const nextZoomAtMax = toClampedNumber(nextSettings?.zoomAtMaxImageZoom, 0.25, 100, DEFAULT_LOUPE_ZOOM_AT_MAX_IMAGE_ZOOM);

  const didResolutionChange = loupeVirtualResolution !== nextVirtualResolution;
  loupeDiameter = nextDiameter;
  loupeVirtualResolution = nextVirtualResolution;
  loupeZoomAtMinImageZoom = nextZoomAtMin;
  loupeZoomAtMaxImageZoom = nextZoomAtMax;
  loupeDynamicZoomMin = Math.min(loupeZoomAtMinImageZoom, loupeZoomAtMaxImageZoom);
  loupeDynamicZoomMax = Math.max(loupeZoomAtMinImageZoom, loupeZoomAtMaxImageZoom);

  if (didResolutionChange || virtualLoupeCanvas === null || virtualLoupeCtx === null) {
    virtualLoupeCanvas = document.createElement('canvas');
    virtualLoupeCanvas.width = loupeVirtualResolution;
    virtualLoupeCanvas.height = loupeVirtualResolution;
    virtualLoupeCtx = virtualLoupeCanvas.getContext('2d');
  }
}

/**
 * Reads loupe settings from layout element data attributes and applies them.
 */
function initializeLoupeSettingsFromDom() {
  applyLoupeSettings({
    diameter: layoutElement?.dataset.loupeDiameter,
    virtualResolution: layoutElement?.dataset.loupeVirtualResolution,
    zoomAtMinImageZoom: layoutElement?.dataset.loupeZoomAtMinImageZoom,
    zoomAtMaxImageZoom: layoutElement?.dataset.loupeZoomAtMaxImageZoom
  });
}

/**
 * Reads the toolbar accent color from the layout element data attributes and applies it.
 */
function initializeThemeFromDom() {
  if (!layoutElement) {
    return;
  }

  const accentRgb = layoutElement.dataset.toolbarGreenAccentRgb;
  if (typeof accentRgb === 'string' && accentRgb.trim().length > 0) {
    applyThemeAccentRgb(accentRgb);
  }
}

/**
 * Reads the configured preview background color from the layout element data attributes and applies it.
 */
function initializePreviewBackgroundFromDom() {
  if (!layoutElement) {
    return;
  }

  const previewBackgroundRgb = layoutElement.dataset.previewBackgroundRgb;
  if (typeof previewBackgroundRgb === 'string' && previewBackgroundRgb.trim().length > 0) {
    applyPreviewBackgroundRgb(previewBackgroundRgb);
  }
}

/**
 * Restores the custom preview background toggle state from local storage.
 */
function initializeCustomBackgroundToggleState() {
  let nextEnabled = false;

  try {
    const storedValue = localStorage.getItem(CUSTOM_BACKGROUND_ENABLED_STORAGE_KEY);
    if (storedValue !== null) {
      nextEnabled = toBooleanFlag(storedValue, nextEnabled);
    }
  } catch {
    // Ignore storage errors and keep default value.
  }

  setCustomBackgroundEnabled(nextEnabled);
}

/**
 * Restores the anti-aliasing state from local storage.
 */
function initializeAntialiasingState() {
  try {
    antialiasingEnabled = toBooleanFlag(localStorage.getItem(ANTIALIASING_ENABLED_STORAGE_KEY) ?? 'false', false);
  } catch {
    // Ignore storage errors and keep default value.
  }

  updateAntialiasingToggleUi();
}

/**
 * Initializes edit persistence behavior from webview data attributes.
 */
function initializeEditPersistenceSettingsFromDom() {
  if (!layoutElement) {
    return;
  }

  saveEditsToOriginalFile = toBooleanFlag(
    layoutElement.dataset.saveEditsToOriginalFile,
    saveEditsToOriginalFile
  );
  persistedUndoAvailable = toBooleanFlag(
    layoutElement.dataset.canUndoPersistedEdit,
    persistedUndoAvailable
  );
  persistedRedoAvailable = toBooleanFlag(
    layoutElement.dataset.canRedoPersistedEdit,
    persistedRedoAvailable
  );
}

/**
 * Applies a new diff sensitivity value and updates the slider and label UI.
 *
 * @param {*} nextSensitivity Candidate sensitivity value (1–100).
 */
function applyCompareDiffSensitivity(nextSensitivity) {
  compareDiffSensitivity = toClampedInteger(
    nextSensitivity,
    1,
    100,
    DEFAULT_COMPARE_DIFF_SENSITIVITY
  );

  if (compareDiffSensitivitySlider instanceof HTMLInputElement) {
    compareDiffSensitivitySlider.value = String(compareDiffSensitivity);
    compareDiffSensitivitySlider.setAttribute('aria-valuenow', String(compareDiffSensitivity));
  }

  if (compareDiffSensitivityValue) {
    compareDiffSensitivityValue.textContent = String(compareDiffSensitivity);
  }
}

/**
 * Reads the stored diff sensitivity from localStorage and applies it.
 */
function initializeCompareDiffSettingsFromDom() {
  let nextSensitivity = DEFAULT_COMPARE_DIFF_SENSITIVITY;

  try {
    const storedValue = localStorage.getItem(COMPARE_DIFF_SENSITIVITY_STORAGE_KEY);
    if (storedValue !== null) {
      nextSensitivity = toClampedInteger(storedValue, 1, 100, nextSensitivity);
    }
  } catch {
    // Ignore storage errors and keep default value.
  }

  applyCompareDiffSensitivity(nextSensitivity);
}

/**
 * Applies a toolbar position class to the zoom toolbar element.
 *
 * @param {string} toolbarPosition Position identifier: 'top', 'bottom', 'left' or 'right'.
 */
function applyToolbarPosition(toolbarPosition) {
  if (!zoomToolbar) {
    return;
  }

  for (const toolbarClass of TOOLBAR_POSITION_CLASSES) {
    zoomToolbar?.classList.remove(toolbarClass);
  }

  if (TOOLBAR_POSITION_CLASSES.includes(`toolbar-pos-${toolbarPosition}`)) {
    zoomToolbar?.classList.add(`toolbar-pos-${toolbarPosition}`);
  }

  applyGalleryNavigationBadgePositionForToolbar(toolbarPosition);
}

/**
 * Sets the toolbar green accent color via a CSS custom property on the layout element.
 *
 * @param {string} accentRgb RGB value string, e.g. '120,200,80'.
 */
function applyThemeAccentRgb(accentRgb) {
  if (!layoutElement || typeof accentRgb !== 'string' || accentRgb.trim().length === 0) {
    return;
  }

  layoutElement.style.setProperty('--toolbar-green-accent-rgb', accentRgb.trim());
}

/**
 * Sets the custom preview background color via a CSS custom property on the layout element.
 *
 * @param {string} backgroundRgb RGB value string, e.g. '32,32,32'.
 */
function applyPreviewBackgroundRgb(backgroundRgb) {
  if (!layoutElement || typeof backgroundRgb !== 'string' || backgroundRgb.trim().length === 0) {
    return;
  }

  layoutElement.style.setProperty('--image-details-custom-background-rgb', backgroundRgb.trim());
}

/**
 * Applies the anti-aliasing state to the preview images and the toolbar toggle.
 * When disabled, images are rendered with nearest-neighbor (pixelated) scaling.
 */
function updateAntialiasingToggleUi() {
  [image, compareImage].forEach((imageElement) => {
    imageElement?.classList.toggle('img-pixelated', !antialiasingEnabled);
  });

  if (!antialiasingToggleButton) {
    return;
  }

  const nextLabel = antialiasingEnabled
    ? 'Disable anti-aliasing'
    : 'Enable anti-aliasing';

  antialiasingToggleButton.classList.toggle('is-active', antialiasingEnabled);
  antialiasingToggleButton.setAttribute('aria-pressed', antialiasingEnabled ? 'true' : 'false');
  antialiasingToggleButton.setAttribute('aria-label', nextLabel);
  antialiasingToggleButton.setAttribute('title', nextLabel);
}

/**
 * Enables or disables anti-aliasing and persists the current choice.
 *
 * @param {boolean} isEnabled Whether anti-aliasing should be enabled.
 */
function setAntialiasingEnabled(isEnabled) {
  antialiasingEnabled = isEnabled;
  updateAntialiasingToggleUi();

  try {
    localStorage.setItem(ANTIALIASING_ENABLED_STORAGE_KEY, String(antialiasingEnabled));
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Synchronizes the custom preview background toggle appearance and preview state.
 */
function updateCustomBackgroundToggleUi() {
  if (!layoutElement || !customBackgroundToggleButton) {
    return;
  }

  layoutElement.classList.toggle('custom-preview-background-enabled', customBackgroundEnabled);
  customBackgroundToggleButton.classList.toggle('is-active', customBackgroundEnabled);

  const nextLabel = customBackgroundEnabled
    ? 'Use theme background'
    : 'Use custom background';

  customBackgroundToggleButton.setAttribute('aria-pressed', customBackgroundEnabled ? 'true' : 'false');
  customBackgroundToggleButton.setAttribute('aria-label', nextLabel);
  customBackgroundToggleButton.setAttribute('title', nextLabel);
}

/**
 * Enables or disables the custom preview background and persists the current choice.
 *
 * @param {boolean} isEnabled Whether the custom preview background should be enabled.
 */
function setCustomBackgroundEnabled(isEnabled) {
  customBackgroundEnabled = Boolean(isEnabled);
  updateCustomBackgroundToggleUi();

  try {
    localStorage.setItem(CUSTOM_BACKGROUND_ENABLED_STORAGE_KEY, String(customBackgroundEnabled));
  } catch {
    // Ignore storage errors.
  }
}
