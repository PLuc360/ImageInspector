/**
 * Selection of the variants embedded in ICO files.
 */

/**
 * Marks the given ICO gallery item as active and updates the selected size badge text.
 *
 * @param {Element} selectedItem The gallery item element to select.
 */
function setActiveIcoGalleryItem(selectedItem) {
  if (!icoGalleryItems.length) {
    return;
  }

  for (const galleryItem of icoGalleryItems) {
    const isSelected = galleryItem === selectedItem;
    galleryItem.classList.toggle('is-active', isSelected);
    galleryItem.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
  }

  if (selectedIcoSizeBadge) {
    const selectedSizeLabel = selectedItem?.getAttribute('data-size-label');
    if (selectedSizeLabel) {
      selectedIcoSizeBadge.textContent = `Selected size: ${selectedSizeLabel}`;
    }
  }
}

/**
 * Finds the ICO gallery item whose source matches the current image source and marks it active.
 */
function syncActiveIcoGalleryItemFromImage() {
  if (!image || !icoGalleryItems.length) {
    return;
  }

  const currentSource = originalImageSource || image.getAttribute('src');
  if (!currentSource) {
    return;
  }

  const matchingItem = icoGalleryItems.find((galleryItem) => galleryItem.getAttribute('data-image-source') === currentSource);
  if (matchingItem) {
    setActiveIcoGalleryItem(matchingItem);
  }
}

/**
 * Collects ICO gallery items from the DOM and attaches click listeners so users can switch
 * between embedded ICO frame sizes.
 */
function initializeIcoGallery() {
  icoGalleryItems = Array.from(document.querySelectorAll('.ico-gallery-item'));
  if (!image || !icoGalleryItems.length) {
    return;
  }

  for (const galleryItem of icoGalleryItems) {
    galleryItem.addEventListener('click', (event) => {
      event.preventDefault();

      const nextSource = galleryItem.getAttribute('data-image-source');
      if (!nextSource) {
        return;
      }

      setActiveIcoGalleryItem(galleryItem);

      if (pipetteMode) {
        setPipetteMode(false);
      }

      originalImageSource = nextSource;
      void applyImageTransformToPreview();
    });
  }

  syncActiveIcoGalleryItemFromImage();
}
