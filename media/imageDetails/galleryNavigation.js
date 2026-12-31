/**
 * Previous/next navigation between gallery images.
 */

/**
 * Applies gallery navigation state and updates UI affordances.
 *
 * @param {{ enabled?: unknown; hasPrevious?: unknown; hasNext?: unknown; positionLabel?: unknown }} navigationState
 */
function applyGalleryNavigationState(navigationState) {
  galleryNavigationEnabled = toBooleanFlag(navigationState?.enabled, false);
  galleryNavigationHasPrevious = galleryNavigationEnabled && toBooleanFlag(navigationState?.hasPrevious, false);
  galleryNavigationHasNext = galleryNavigationEnabled && toBooleanFlag(navigationState?.hasNext, false);
  galleryNavigationPositionLabelText = typeof navigationState?.positionLabel === 'string'
    ? navigationState.positionLabel.trim()
    : '';

  const visibilityClassAction = galleryNavigationEnabled ? 'remove' : 'add';
  galleryNavPrevButton?.classList[visibilityClassAction]('is-hidden');
  galleryNavNextButton?.classList[visibilityClassAction]('is-hidden');
  galleryNavPositionLabel?.classList[visibilityClassAction]('is-hidden');

  if (galleryNavPrevButton instanceof HTMLButtonElement) {
    galleryNavPrevButton.disabled = !galleryNavigationHasPrevious;
  }

  if (galleryNavNextButton instanceof HTMLButtonElement) {
    galleryNavNextButton.disabled = !galleryNavigationHasNext;
  }

  if (galleryNavPositionLabel instanceof HTMLElement) {
    galleryNavPositionLabel.textContent = galleryNavigationPositionLabelText;
  }
}

/**
 * Requests gallery navigation from the extension host.
 *
 * @param {'prev' | 'next'} direction Navigation direction.
 */
function requestGalleryNavigation(direction) {
  if (!galleryNavigationEnabled) {
    return;
  }

  if (direction === 'prev' && !galleryNavigationHasPrevious) {
    return;
  }

  if (direction === 'next' && !galleryNavigationHasNext) {
    return;
  }

  vscode?.postMessage({ type: 'navigate-gallery-image', direction });
}

/**
 * Initializes gallery navigation state from layout dataset values.
 */
function initializeGalleryNavigationFromDom() {
  applyGalleryNavigationState({
    enabled: layoutElement?.dataset?.galleryNavigationEnabled,
    hasPrevious: layoutElement?.dataset?.galleryNavigationHasPrevious,
    hasNext: layoutElement?.dataset?.galleryNavigationHasNext,
    positionLabel: layoutElement?.dataset?.galleryNavigationPositionLabel
  });

  applyGalleryNavigationBadgePositionForToolbar(getCurrentToolbarPosition());
}

/**
 * Applies the gallery navigation badge anchor according to toolbar position.
 *
 * When the toolbar is at the top, the badge is shown at the bottom.
 * When the toolbar is at the bottom, the badge is shown at the top.
 *
 * @param {string} toolbarPosition Position identifier: 'top', 'bottom', 'left' or 'right'.
 */
function applyGalleryNavigationBadgePositionForToolbar(toolbarPosition) {
  if (!(galleryNavPositionLabel instanceof HTMLElement)) {
    return;
  }

  galleryNavPositionLabel.classList.remove('gallery-nav-position-top', 'gallery-nav-position-bottom');

  if (toolbarPosition === 'top') {
    galleryNavPositionLabel.classList.add('gallery-nav-position-bottom');
    return;
  }

  if (toolbarPosition === 'bottom') {
    galleryNavPositionLabel.classList.add('gallery-nav-position-top');
    return;
  }

  galleryNavPositionLabel.classList.add('gallery-nav-position-top');
}

/**
 * Resolves the current toolbar position from CSS classes.
 *
 * @returns {string} Current toolbar position token.
 */
function getCurrentToolbarPosition() {
  if (!(zoomToolbar instanceof HTMLElement)) {
    return 'top';
  }

  if (zoomToolbar.classList.contains('toolbar-pos-bottom')) {
    return 'bottom';
  }

  if (zoomToolbar.classList.contains('toolbar-pos-left')) {
    return 'left';
  }

  if (zoomToolbar.classList.contains('toolbar-pos-right')) {
    return 'right';
  }

  return 'top';
}
