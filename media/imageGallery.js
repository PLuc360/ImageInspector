
/**
 * Webview script for folder gallery rendering, sorting, filtering, and selection.
 */
(function() {
  'use strict';
  window.__imageGalleryJS_OK = true;

  window.vscodeApi = window.vscodeApi || (typeof window.acquireVsCodeApi === 'function' ? window.acquireVsCodeApi() : undefined);
  const galleryId = document.body?.dataset?.galleryId || location.pathname;
  /** Number of displayed subfolder levels, -1 for all. */
  const subfolderDepth = Number(document.body?.dataset?.subfolderDepth ?? 0);
  // Persist the folder path so VS Code can restore this gallery after a restart.
  window.vscodeApi?.setState({ folderPath: galleryId });
  const storageKey = `galleryThumbSize:${galleryId}`;
  const galleryStateKey = `galleryViewState:${galleryId}`;
  window.selectionKey = `gallerySelectedIndexes:${galleryId}`;
  const scrollKey = `galleryScrollY:${galleryId}`;
  const SORT_KEYS = ['name', 'type', 'size', 'dimensions', 'date', 'folder'];
  const persistedGalleryState = readPersistedGalleryState();

  const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  let galleryImages = [];
  let galleryDataReceived = false;
  /** Whether some images come from subfolders. */
  let hasFolders = false;
  /** Revision of the host image list matching `galleryImages`. */
  let galleryRevision = -1;

  /**
   * Builds the centered empty-state markup.
   * @param {boolean} filteredOut True when images exist but none match the filters.
   * @returns {string} HTML markup.
   */
  function buildGalleryEmptyStateMarkup(filteredOut) {
    const title = filteredOut ? 'No matching images' : 'No images found';
    const subtitle = filteredOut
      ? 'No image matches the current filters.'
      : 'This folder does not contain any supported image.';
    return '<div class="gallery-empty"><div class="gallery-empty-icon" aria-hidden="true">'
      + '<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">'
      + '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-8 8"/></svg></div>'
      + '<p class="gallery-empty-title">' + title + '</p>'
      + '<p class="gallery-empty-subtitle">' + subtitle + '</p></div>';
  }
  let selectedIndexes = [];
  let currentFilterTypes = persistedGalleryState.filterTypes;
  let currentSearchQuery = persistedGalleryState.searchQuery;
  let currentSearchMatchers = buildSearchMatchers(currentSearchQuery);
  let currentSort = persistedGalleryState.sort;
  let currentSortOrder = persistedGalleryState.sortOrder;
  const MIN_THUMB_SIZE = 196;
  const MAX_THUMB_SIZE = 512;
  const ZOOM_STEP = 16;
  const LARGE_GALLERY_RENDER_THRESHOLD = 2500;
  const VIRTUAL_GALLERY_OVERSCAN_ROWS = 3;
  let currentThumbSize = (() => {
    const saved = parseInt(localStorage.getItem(storageKey) || '', 10);
    return !isNaN(saved) ? Math.max(MIN_THUMB_SIZE, Math.min(MAX_THUMB_SIZE, saved)) : MIN_THUMB_SIZE;
  })();
  const LAZY_IMAGE_PRELOAD_MARGIN_PX = 1400;
  const EMPTY_IMAGE_SRC = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
  let scheduledRowPreload = 0;
  let scheduledScrollSave = 0;
  let scheduledGalleryRefresh = 0;
  let scheduledMetaUpdateFlush = 0;
  let scheduledProgressUpdate = 0;
  let scheduledNavigationOrderSync = 0;
  let scheduledVirtualWindowRender = 0;
  let pendingVirtualWindowForceRender = false;
  let lastNavigationOrderSignature = '';
  let currentRenderedOrderIndexes = [];
  const pendingMetaUpdates = new Map();
  const loadedImageSources = new Set();
  const virtualGalleryState = {
    enabled: false,
    grid: null,
    images: [],
    columnCount: 1,
    rowHeight: 0,
    startIndex: -1,
    endIndex: -1
  };
  /** Image being copied, whose source was requested from the host. */
  let pendingImageSource = null;
  /** Image to scroll to once the gallery is visible. */
  let pendingRevealPath = '';
  let selectionAnchorIndex = -1;
  /** Image kept in place while the thumbnail size changes. */
  let resizeAnchorIndex = -1;
  /** Last image reached with the keyboard or the mouse, from which the arrow keys move. */
  let cursorPath = '';
  let lastDeleteSelectionRequestAt = 0;
  let lastScrollAt = 0;

  /**
   * Applies the accent color used by gallery visual effects.
   * @param {string} accentRgb RGB accent color value.
   */
  function applyThemeAccentRgb(accentRgb) {
    if (!(document.body instanceof HTMLElement) || typeof accentRgb !== 'string') {
      return;
    }

    const normalizedAccent = accentRgb.trim();
    if (!normalizedAccent) {
      return;
    }

    document.body.dataset.toolbarGreenAccentRgb = normalizedAccent;
    document.body.style.setProperty('--toolbar-green-accent-rgb', normalizedAccent);
  }

  /**
   * Reads the initial accent color from DOM attributes.
   */
  function initializeThemeFromDom() {
    const accentRgb = document.body?.dataset?.toolbarGreenAccentRgb;
    if (typeof accentRgb === 'string' && accentRgb.trim().length > 0) {
      applyThemeAccentRgb(accentRgb);
    }
  }

  /**
   * Escapes a string so it can be safely injected into HTML.
   * @param {unknown} value Input value to process.
   * @returns {string} The escaped string.
   */
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Returns a stable lowercase type key for sorting and filtering.
   * It prefers the file extension so the menu matches the badge shown on each tile.
   * @param {any} img Gallery image metadata object.
   * @returns {string} The normalized image type key.
   */
  function getImageTypeKey(img) {
    const fileName = String(img?.name ?? '').trim();
    const extMatch = fileName.match(/\.([a-z0-9]+)$/i);
    if (extMatch) {
      return extMatch[1].toLowerCase();
    }

    const rawType = String(img?.type ?? '').trim().toLowerCase();
    if (!rawType || rawType === 'loading...' || rawType === 'unknown' || rawType === 'n/a') {
      return '';
    }

    return rawType;
  }

  /**
   * Returns the user-facing type label displayed in the gallery UI.
   * @param {any} img Gallery image metadata object.
   * @returns {string} The display label for the image type.
   */
  function getImageTypeLabel(img) {
    const typeKey = getImageTypeKey(img);
    return typeKey ? typeKey.toUpperCase() : 'UNKNOWN';
  }

  /**
   * Normalizes a list of selected type keys.
   * @param {Iterable<string>} values Values to normalize.
   * @returns {string[]} The normalized and sorted type keys.
   */
  function normalizeTypeFilters(values) {
    return Array.from(
      new Set(
        Array.from(values, (value) => String(value ?? '').trim().toLowerCase())
          .filter(Boolean)
      )
    ).sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base', numeric: true }));
  }

  /**
   * Normalizes the free-text query used to filter gallery items.
   * @param {unknown} value Raw search value.
   * @returns {string} The normalized query.
   */
  function normalizeSearchQuery(value) {
    return String(value ?? '').trim().toLowerCase();
  }

  /**
   * Builds a file-name contains matcher.
   * @param {string} fragment Lowercase text fragment to match.
   * @returns {(img: any) => boolean} Predicate returning true when the image name contains the fragment.
   */
  function createNameContainsMatcher(fragment) {
    return (img) => String(img?.name ?? '').toLowerCase().includes(fragment);
  }

  /**
   * Parses one structured search token.
   * Supported forms include `type:png`, `name:warm`, `folder:icons`, `width>1000`, and `height<=512`.
   * @param {string} token Lowercase token to parse.
   * @returns {((img: any) => boolean) | null} A matcher for the token, or null when it is not structured.
   */
  function parseStructuredSearchToken(token) {
    const fieldMatch = token.match(/^(type|name|folder):(.+)$/i);
    if (fieldMatch) {
      const fieldName = fieldMatch[1].toLowerCase();
      const rawValue = fieldMatch[2].trim().toLowerCase();
      if (!rawValue) {
        return null;
      }

      if (fieldName === 'type') {
        const normalizedType = rawValue.replace(/^\./, '');
        return (img) => getImageTypeKey(img) === normalizedType;
      }

      if (fieldName === 'name') {
        return createNameContainsMatcher(rawValue);
      }

      if (fieldName === 'folder') {
        return (img) => String(img?.folder ?? '').toLowerCase().includes(rawValue);
      }
    }

    const numericMatch = token.match(/^(width|height|size)(<=|>=|=|:|<|>)(\d+)$/i);
    if (!numericMatch) {
      return null;
    }

    const fieldName = numericMatch[1].toLowerCase();
    const operator = numericMatch[2] === ':' ? '=' : numericMatch[2];
    const expectedValue = Number.parseInt(numericMatch[3], 10);
    if (!Number.isFinite(expectedValue)) {
      return null;
    }

    return (img) => {
      const actualValue = Number(img?.[fieldName]);
      if (!Number.isFinite(actualValue)) {
        return false;
      }

      if (operator === '>') {
        return actualValue > expectedValue;
      }

      if (operator === '>=') {
        return actualValue >= expectedValue;
      }

      if (operator === '<') {
        return actualValue < expectedValue;
      }

      if (operator === '<=') {
        return actualValue <= expectedValue;
      }

      return actualValue === expectedValue;
    };
  }

  /**
   * Builds the active search predicates for the current query.
   * Plain text keeps the legacy file-name substring behavior. Structured tokens are combined with free-text tokens.
   * @param {string} searchQuery Normalized raw search query.
   * @returns {Array<(img: any) => boolean>} Predicates that must all match.
   */
  function buildSearchMatchers(searchQuery) {
    const normalizedQuery = normalizeSearchQuery(searchQuery);
    if (!normalizedQuery) {
      return [];
    }

    const rawTokens = normalizedQuery.split(/\s+/).filter(Boolean);
    const structuredMatchers = [];
    const freeTextTokens = [];

    rawTokens.forEach((token) => {
      const matcher = parseStructuredSearchToken(token);
      if (matcher) {
        structuredMatchers.push(matcher);
        return;
      }

      freeTextTokens.push(token);
    });

    if (structuredMatchers.length === 0) {
      return [createNameContainsMatcher(normalizedQuery)];
    }

    return structuredMatchers.concat(freeTextTokens.map((token) => createNameContainsMatcher(token)));
  }

  /**
   * Reads the persisted sort and filter state for this gallery.
   * @returns {{ filterTypes: string[], searchQuery: string, sort: string, sortOrder: string }}
   */
  function readPersistedGalleryState() {
    try {
      const rawState = localStorage.getItem(galleryStateKey);
      if (!rawState) {
        return { filterTypes: [], searchQuery: '', sort: 'name', sortOrder: 'asc' };
      }

      const savedState = JSON.parse(rawState);
      const filterTypes = normalizeTypeFilters(Array.isArray(savedState?.filterTypes) ? savedState.filterTypes : []);
      const searchQuery = normalizeSearchQuery(savedState?.searchQuery);
      const sort = SORT_KEYS.includes(savedState?.sort) ? savedState.sort : 'name';
      const sortOrder = savedState?.sortOrder === 'desc' ? 'desc' : 'asc';

      return { filterTypes, searchQuery, sort, sortOrder };
    } catch {
      return { filterTypes: [], searchQuery: '', sort: 'name', sortOrder: 'asc' };
    }
  }

  /**
   * Persists the current sort and filter state for this gallery.
   */
  function persistGalleryState() {
    localStorage.setItem(galleryStateKey, JSON.stringify({
      filterTypes: currentFilterTypes,
      searchQuery: currentSearchQuery,
      sort: currentSort,
      sortOrder: currentSortOrder
    }));
  }

  /**
   * Indicates whether one or more type filters are currently active.
   * @returns {boolean} True when at least one type filter is active.
   */
  function hasActiveTypeFilters() {
    return currentFilterTypes.length > 0;
  }

  /**
   * Indicates whether a free-text search is currently active.
   * @returns {boolean} True when a normalized search query is present.
   */
  function hasActiveTextSearch() {
    return currentSearchMatchers.length > 0;
  }

  /**
   * Checks whether an image matches the current search query.
   * @param {any} img Gallery image metadata object.
   * @returns {boolean} True when all active search predicates match.
   */
  function matchesTextSearch(img) {
    if (!hasActiveTextSearch()) {
      return true;
    }

    return currentSearchMatchers.every((matcher) => matcher(img));
  }

  /**
   * Returns the compact label displayed on the file type filter dropdown.
   * @param {string[]} availableTypes Available file type keys.
   * @returns {string} The filter summary label.
   */
  function getTypeFilterSummaryLabel(availableTypes) {
    if (!Array.isArray(availableTypes) || availableTypes.length === 0 || !hasActiveTypeFilters()) {
      return 'All types';
    }

    if (currentFilterTypes.length === 1) {
      return currentFilterTypes[0].toUpperCase();
    }

    return `${currentFilterTypes.length} types`;
  }

  /**
   * Returns the current gallery items with stable original indexes.
   * @returns {Array<{ img: any, index: number }>}
   */
  function getFilteredSortedImages() {
    const images = galleryImages
      .map((img, index) => ({ img, index }))
      .filter(({ img }) => (!hasActiveTypeFilters() || currentFilterTypes.includes(getImageTypeKey(img)))
        && matchesTextSearch(img));

    images.sort((left, right) => {
      const leftName = String(left.img?.name ?? '');
      const rightName = String(right.img?.name ?? '');
      const leftType = getImageTypeLabel(left.img);
      const rightType = getImageTypeLabel(right.img);
      const leftSize = typeof left.img?.size === 'number' ? left.img.size : 0;
      const rightSize = typeof right.img?.size === 'number' ? right.img.size : 0;
      const leftDate = getSortModifiedTimestamp(left.img);
      const rightDate = getSortModifiedTimestamp(right.img);
      let cmp = 0;

      if (currentSort === 'name') {
        cmp = NAME_COLLATOR.compare(leftName, rightName);
      } else if (currentSort === 'type') {
        cmp = NAME_COLLATOR.compare(leftType, rightType)
          || NAME_COLLATOR.compare(leftName, rightName);
      } else if (currentSort === 'size') {
        cmp = (leftSize - rightSize)
          || NAME_COLLATOR.compare(leftName, rightName);
      } else if (currentSort === 'dimensions') {
        cmp = (getPixelCount(left.img) - getPixelCount(right.img))
          || NAME_COLLATOR.compare(leftName, rightName);
      } else if (currentSort === 'date') {
        cmp = (leftDate - rightDate)
          || NAME_COLLATOR.compare(leftName, rightName);
      } else if (currentSort === 'folder') {
        cmp = NAME_COLLATOR.compare(left.img?.folder ?? '', right.img?.folder ?? '')
          || NAME_COLLATOR.compare(leftName, rightName);
      }

      return currentSortOrder === 'asc' ? cmp : -cmp;
    });

    return images;
  }

  /**
   * Returns the number of pixels of an image.
   * @param {any} img Gallery image metadata object.
   * @returns {number} Pixel count, or 0 when unknown.
   */
  function getPixelCount(img) {
    return (Number(img?.width) || 0) * (Number(img?.height) || 0);
  }

  /**
   * Returns the stable modified timestamp used for date sorting.
   *
   * Gallery sessions keep this value fixed for images edited from Image Details,
   * so the current item does not jump to a new position immediately after save.
   *
   * @param {any} img Gallery image metadata object.
   * @returns {number} Timestamp used for sorting, or 0 when unavailable.
   */
  function getSortModifiedTimestamp(img) {
    const preferredTimestamp = Number(img?.sortMtimeMs);
    if (Number.isFinite(preferredTimestamp) && preferredTimestamp > 0) {
      return preferredTimestamp;
    }

    const fallbackTimestamp = Number(img?.mtimeMs);
    return Number.isFinite(fallbackTimestamp) && fallbackTimestamp > 0
      ? fallbackTimestamp
      : 0;
  }

  /**
   * Synchronizes the visual selection state with stored indexes.
   */
  function syncSelectionClasses() {
    const selected = new Set(selectedIndexes);
    document.querySelectorAll('.gallery-item').forEach((el) => {
      if (!(el instanceof HTMLElement)) return;
      const idx = parseInt(el.dataset.index ?? '-1', 10);
      el.classList.toggle('is-selected', selected.has(idx));
    });

    updateSelectionToolbar();
  }

  /**
   * Returns valid selected indexes while preserving the selection order.
   * @returns {number[]} The selected indexes in stable order.
   */
  function getOrderedSelectedIndexes() {
    return Array.from(new Set(selectedIndexes))
      .filter((index) => Number.isInteger(index) && index >= 0 && index < galleryImages.length);
  }

  /**
   * Updates the compare/delete actions and selection counter in the toolbar.
   */
  function updateSelectionToolbar() {
    const orderedSelectedIndexes = getOrderedSelectedIndexes();
    const selectedCount = orderedSelectedIndexes.length;
    const deleteButton = document.getElementById('delete-selected-button');
    const compareSplitButton = document.getElementById('compare-selected-split-button');
    const compareSideBySideButton = document.getElementById('compare-selected-side-by-side-button');
    const selectionCount = document.getElementById('gallery-selection-count');
    const compareActionLabel = selectedCount === 2
      ? 'Compare the 2 selected images'
      : (selectedCount > 2 ? 'Select exactly 2 images to compare' : 'Select 2 images to compare');

    if (selectionCount instanceof HTMLElement) {
      selectionCount.textContent = String(selectedCount);
    }

    if (compareSplitButton instanceof HTMLButtonElement) {
      compareSplitButton.disabled = selectedCount !== 2;
      compareSplitButton.title = selectedCount === 2
        ? 'Compare the 2 selected images with before/after'
        : compareActionLabel;
      compareSplitButton.setAttribute('aria-label', compareSplitButton.title);
    }

    if (compareSideBySideButton instanceof HTMLButtonElement) {
      compareSideBySideButton.disabled = selectedCount !== 2;
      compareSideBySideButton.title = selectedCount === 2
        ? 'Compare the 2 selected images side by side'
        : compareActionLabel;
      compareSideBySideButton.setAttribute('aria-label', compareSideBySideButton.title);
    }

    if (deleteButton instanceof HTMLButtonElement) {
      deleteButton.disabled = selectedCount === 0;
      deleteButton.title = selectedCount > 0
        ? (selectedCount === 1 ? 'Delete 1 selected image' : `Delete ${selectedCount} selected images`)
        : 'Select images to delete';
      deleteButton.setAttribute('aria-label', deleteButton.title);
    }
  }

  /**
   * Displays the toolbar halo animation on interaction.
   * @param {HTMLElement | null | undefined} element Target DOM element.
   */
  function showToolbarClickHalo(element) {
    if (!(element instanceof HTMLElement)) return;
    element.classList.remove('click-halo');
    void element.offsetWidth;
    element.classList.add('click-halo');
  }

  /**
   * Updates the toolbar count label according to the current filters.
   * @param {number} visibleCount Number of currently visible items.
   * @param {number} totalCount Total number of items.
   */
  function updateGalleryCount(visibleCount, totalCount) {
    const countElement = document.querySelector('.gallery-count');
    if (!(countElement instanceof HTMLElement)) return;

    const visibleLabel = visibleCount === 1 ? '1 image' : `${visibleCount} images`;
    if (visibleCount === totalCount) {
      countElement.textContent = visibleLabel;
      return;
    }

    const totalLabel = totalCount === 1 ? '1 image' : `${totalCount} images`;
    countElement.textContent = `${visibleLabel} shown / ${totalLabel}`;
  }

  /**
   * Updates the temporary gallery loading progress UI in the toolbar.
   * @param {{ active?: boolean; completed?: number; total?: number; label?: string }} progress
   */
  function updateGalleryLoadingProgress(progress) {
    const progressContainer = document.getElementById('gallery-load-progress');
    const progressLabel = document.getElementById('gallery-load-progress-label');
    const progressTrack = document.querySelector('.gallery-load-progress-track');
    const progressBar = document.getElementById('gallery-load-progress-bar');

    if (!(progressContainer instanceof HTMLElement)
      || !(progressLabel instanceof HTMLElement)
      || !(progressTrack instanceof HTMLElement)
      || !(progressBar instanceof HTMLElement)) {
      return;
    }

    const isActive = progress?.active === true;
    if (!isActive) {
      progressContainer.hidden = true;
      progressContainer.style.display = 'none';
      progressTrack.setAttribute('aria-valuenow', '100');
      progressBar.style.width = '100%';
      return;
    }

    const total = Math.max(0, Number.isFinite(progress?.total) ? Number(progress.total) : 0);
    const completed = Math.max(0, Number.isFinite(progress?.completed) ? Number(progress.completed) : 0);
    const safeTotal = total > 0 ? total : 1;
    const ratio = Math.max(0, Math.min(1, completed / safeTotal));
    const percent = Math.round(ratio * 100);
    const labelPrefix = typeof progress?.label === 'string' && progress.label.trim().length > 0
      ? progress.label.trim()
      : 'Loading gallery metadata...';

    progressContainer.hidden = false;
    progressContainer.style.display = 'inline-flex';
    progressLabel.textContent = `${labelPrefix} ${percent}%`;
    progressTrack.setAttribute('aria-valuenow', String(percent));
    progressBar.style.width = `${String(percent)}%`;
  }

  /**
   * Schedules a single progress update in the next animation frame, coalescing rapid calls.
   */
  function scheduleProgressUpdate() {
    if (scheduledProgressUpdate) {
      return;
    }

    scheduledProgressUpdate = window.requestAnimationFrame(() => {
      scheduledProgressUpdate = 0;
      syncGalleryLoadingProgressFromImages();
    });
  }

  /**
   * Indicates whether one gallery item still has placeholder metadata.
   * @param {any} image Image metadata object.
   * @returns {boolean} True when metadata is still pending.
   */
  function isMetadataPending(image) {
    return String(image?.type ?? '').trim().toLowerCase() === 'loading...';
  }

  /**
   * Recomputes and applies loading progress from the current gallery state.
   */
  function syncGalleryLoadingProgressFromImages() {
    const totalImages = galleryImages.length;
    const pendingImages = galleryImages.reduce((count, image) => (
      isMetadataPending(image) ? count + 1 : count
    ), 0);

    if (pendingImages > 0) {
      updateGalleryLoadingProgress({
        active: true,
        completed: totalImages - pendingImages,
        total: totalImages,
        label: 'Loading gallery metadata...'
      });
      return;
    }

    updateGalleryLoadingProgress({ active: false, completed: totalImages, total: totalImages });
  }

  /**
   * Applies the selection of a duplicate group, and scrolls to one of its files.
   * @param {{ filePaths: string[]; focusedPath?: string }} message Selected files, and file to show if any.
   */
  function selectDuplicateFiles({ filePaths, focusedPath }) {
    const selectedPaths = new Set(filePaths);
    // Images hidden by the filters are never selected.
    selectedIndexes = currentRenderedOrderIndexes.filter((index) => selectedPaths.has(galleryImages[index]?.filePath));
    selectionAnchorIndex = selectedIndexes.length > 0 ? selectedIndexes[selectedIndexes.length - 1] : -1;
    syncSelectionClasses();
    localStorage.setItem(window.selectionKey, JSON.stringify(selectedIndexes));
    focusGalleryItemByIndex(galleryImages.findIndex((image) => image.filePath === focusedPath));
  }

  /**
   * Requests the full-size source of an image from the host.
   *
   * @param {string} filePath Image file path.
   * @returns {Promise<string>} Image URI.
   */
  function requestImageSource(filePath) {
    return new Promise((resolve) => {
      pendingImageSource = { filePath, resolve };
      window.vscodeApi?.postMessage({ type: 'request-image-source', filePaths: [filePath] });
    });
  }

  /**
   * Builds the HTML for one gallery card.
   * @param {any} img Gallery image metadata object.
   * @param {number} index Gallery item index.
   * @returns {string} The HTML markup for one gallery item.
   */
  function buildGalleryItemMarkup(img, index) {
    const extMatch = img.name.match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : '';
    const typeLabel = getImageTypeLabel(img);
    const badgeClass = [
      'png','jpg','jpeg','gif','bmp','webp','svg','tiff','tif','avif','heic','heif','ico'
    ].includes(ext) ? `badge badge-ext-${ext}` : 'badge';
    const sizeVal = formatFileSize(img.size);
    const dateVal = formatModifiedDate(img.mtimeMs);
    const dimVal = formatImageDimensions(img);
    const rawThumbSrc = img.thumbUrl || '';
    const thumbSrc = escapeHtml(rawThumbSrc);
    const isLoaded = loadedImageSources.has(rawThumbSrc);
    const shouldEagerlyRenderThumb = virtualGalleryState.enabled && rawThumbSrc;
    const initialSrc = isLoaded || shouldEagerlyRenderThumb ? thumbSrc : EMPTY_IMAGE_SRC;
    const imageClassName = isLoaded ? 'is-loaded' : '';
    const loadedState = isLoaded ? 'true' : 'false';

    return `
      <div class="gallery-item" data-index="${index}" data-file-path="${escapeHtml(img.filePath || '')}" data-name="${escapeHtml(img.name)}" data-type="${escapeHtml(img.type)}" data-size="${img.size}" data-mtime-ms="${String(img.mtimeMs ?? 0)}" data-sort-mtime-ms="${String(img.sortMtimeMs ?? img.mtimeMs ?? 0)}" data-width="${img.width}" data-height="${img.height}">
        <div class="gallery-thumb">
          <img class="${imageClassName}" src="${initialSrc}" data-src="${thumbSrc}" data-loaded="${loadedState}" alt="${escapeHtml(img.name)}" decoding="async" />
        </div>
        <div class="gallery-label" title="${escapeHtml(img.name)}">${escapeHtml(img.name)}</div>
        <div class="gallery-folder" title="${escapeHtml(img.folder)}">${escapeHtml(img.folder)}</div>
        <div class="gallery-meta">
          <span class="meta-type ${badgeClass}">${escapeHtml(typeLabel)}</span>
          <span class="meta-size badge">${sizeVal}</span>
          <span class="meta-date badge">${escapeHtml(dateVal)}</span>
          <span class="meta-dim badge">${dimVal}</span>
        </div>
      </div>
    `;
  }

  /**
   * Creates one gallery card element from the HTML markup builder.
   * @param {any} img Gallery image metadata object.
   * @param {number} index Gallery item index.
   * @returns {HTMLElement | null} Created gallery item element.
   */
  function createGalleryItemElement(img, index) {
    const template = document.createElement('template');
    template.innerHTML = buildGalleryItemMarkup(img, index).trim();
    const item = template.content.firstElementChild;
    return item instanceof HTMLElement ? item : null;
  }

  /**
   * Applies metadata to an existing gallery card element.
   * @param {HTMLElement} item Target rendered gallery item.
   * @param {any} meta Metadata payload to apply.
   * @param {number} index Current gallery index.
   */
  function patchGalleryItemElement(item, meta, index) {
    const currentImage = meta || {};

    item.dataset.index = String(index);
    item.dataset.filePath = String(meta?.filePath ?? '');
    item.dataset.name = String(meta?.name ?? '');
    item.dataset.type = String(meta?.type ?? '');
    item.dataset.size = String(meta?.size ?? 0);
    item.dataset.mtimeMs = String(meta?.mtimeMs ?? 0);
    item.dataset.sortMtimeMs = String(meta?.sortMtimeMs ?? meta?.mtimeMs ?? 0);
    item.dataset.width = String(meta?.width ?? 0);
    item.dataset.height = String(meta?.height ?? 0);

    const label = item.querySelector('.gallery-label');
    if (label) {
      label.textContent = String(meta?.name ?? '');
      label.title = label.textContent;
    }

    const folder = item.querySelector('.gallery-folder');
    if (folder instanceof HTMLElement) {
      folder.textContent = String(meta?.folder ?? '');
      folder.title = folder.textContent;
    }

    const image = item.querySelector('.gallery-thumb img');
    if (image instanceof HTMLImageElement) {
      const nextImageSource = String(meta?.thumbUrl || currentImage.thumbUrl || '');
      const previousImageSource = image.dataset.src || image.currentSrc || image.src || '';
      const shouldKeepLoadedState = nextImageSource && nextImageSource === previousImageSource;
      image.dataset.src = nextImageSource;
      image.alt = String(meta?.name ?? '');

      if (!shouldKeepLoadedState) {
        image.dataset.loaded = 'false';
        image.classList.remove('is-loaded');
        image.src = EMPTY_IMAGE_SRC;
      }

      loadGalleryImageIfNearViewport(image);
    }

    const metaType = item.querySelector('.meta-type');
    if (metaType) {
      const extMatch = String(meta?.name ?? '').match(/\.([a-z0-9]+)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : '';
      metaType.className = 'meta-type badge';
      if ([
        'png','jpg','jpeg','gif','bmp','webp','svg','tiff','tif','avif','heic','heif','ico'
      ].includes(ext)) {
        metaType.classList.add(`badge-ext-${ext}`);
      }
      metaType.textContent = getImageTypeLabel(currentImage);
    }

    const metaSize = item.querySelector('.meta-size');
    if (metaSize) {
      metaSize.textContent = formatFileSize(meta?.size);
    }

    const metaDate = item.querySelector('.meta-date');
    if (metaDate) {
      metaDate.textContent = formatModifiedDate(meta?.mtimeMs);
    }

    const metaDim = item.querySelector('.meta-dim');
    if (metaDim) {
      metaDim.textContent = formatImageDimensions(meta);
    }
  }

  /**
   * Reconciles the gallery grid by reusing existing DOM nodes whenever possible.
   * @param {HTMLElement} grid Gallery grid container.
   * @param {Array<{ img: any, index: number }>} images Current filtered and sorted gallery items.
   */
  function reconcileGalleryGrid(grid, images) {
    const existingItemsByFilePath = new Map();
    grid.querySelectorAll('.gallery-item').forEach((item) => {
      if (!(item instanceof HTMLElement)) {
        return;
      }

      const filePath = String(item.dataset.filePath ?? '');
      if (filePath) {
        existingItemsByFilePath.set(filePath, item);
      }
    });

    const fragment = document.createDocumentFragment();
    for (const { img, index } of images) {
      const filePath = String(img?.filePath ?? '');
      const existingItem = filePath ? existingItemsByFilePath.get(filePath) : undefined;
      const nextItem = existingItem instanceof HTMLElement
        ? existingItem
        : createGalleryItemElement(img, index);

      if (!(nextItem instanceof HTMLElement)) {
        continue;
      }

      patchGalleryItemElement(nextItem, img, index);
      fragment.appendChild(nextItem);
    }

    grid.replaceChildren(fragment);
  }

  /**
   * Returns the estimated minimum column width used by the responsive grid.
   * @returns {number} Estimated grid column width in pixels.
   */
  function getEstimatedGalleryColumnWidth() {
    return currentThumbSize + 8;
  }

  /**
   * Returns the current resolved gap metrics for the gallery grid.
   * @param {HTMLElement} grid Gallery grid container.
   * @returns {{ columnGap: number, rowGap: number }} Resolved gap metrics.
   */
  function getGalleryGridGapMetrics(grid) {
    const computedStyle = window.getComputedStyle(grid);
    const rawColumnGap = parseFloat(computedStyle.columnGap || computedStyle.gap || '0');
    const rawRowGap = parseFloat(computedStyle.rowGap || computedStyle.gap || '0');
    return {
      columnGap: Number.isFinite(rawColumnGap) ? rawColumnGap : 0,
      rowGap: Number.isFinite(rawRowGap) ? rawRowGap : 0
    };
  }

  /**
   * Estimates one gallery row height before a measured value is available.
   * @returns {number} Estimated row height in pixels.
   */
  function estimateGalleryRowHeight() {
    return currentThumbSize + 86;
  }

  /**
   * Computes the number of active columns in the responsive gallery grid.
   * @param {HTMLElement} grid Gallery grid container.
   * @returns {number} Active column count.
   */
  function getGalleryGridColumnCount(grid) {
    const { columnGap } = getGalleryGridGapMetrics(grid);
    const minimumColumnWidth = getEstimatedGalleryColumnWidth();
    const availableWidth = Math.max(grid.clientWidth, minimumColumnWidth);
    return Math.max(1, Math.floor((availableWidth + columnGap) / (minimumColumnWidth + columnGap)));
  }

  /**
   * Cancels any scheduled virtual window refresh.
   */
  function cancelVirtualWindowRender() {
    if (scheduledVirtualWindowRender) {
      window.cancelAnimationFrame(scheduledVirtualWindowRender);
      scheduledVirtualWindowRender = 0;
    }

    pendingVirtualWindowForceRender = false;
  }

  /**
   * Schedules one virtual window refresh on the next animation frame.
   * @param {boolean} [force=false] When true, forces a rebuild even if the visible range is unchanged.
   */
  function scheduleVirtualWindowRender(force = false) {
    if (!virtualGalleryState.enabled) {
      return;
    }

    if (force) {
      pendingVirtualWindowForceRender = true;
    }

    if (scheduledVirtualWindowRender) {
      return;
    }

    scheduledVirtualWindowRender = window.requestAnimationFrame(() => {
      const shouldForceRender = pendingVirtualWindowForceRender;
      pendingVirtualWindowForceRender = false;
      scheduledVirtualWindowRender = 0;
      renderVirtualGalleryWindow(shouldForceRender);
    });
  }

  /**
   * Renders only the visible slice of a very large gallery.
   * @param {boolean} [force=false] When true, forces a rebuild even if the visible range is unchanged.
   */
  function renderVirtualGalleryWindow(force = false) {
    if (!virtualGalleryState.enabled
      || !(virtualGalleryState.grid instanceof HTMLElement)
      || !Array.isArray(virtualGalleryState.images)) {
      return;
    }

    const grid = virtualGalleryState.grid;
    const images = virtualGalleryState.images;
    const columnCount = getGalleryGridColumnCount(grid);
    const totalRows = Math.max(1, Math.ceil(images.length / columnCount));
    const hasMeasuredRowHeight = virtualGalleryState.rowHeight > 0;
    const rowHeight = hasMeasuredRowHeight ? virtualGalleryState.rowHeight : estimateGalleryRowHeight();
    const overscanPixels = rowHeight * VIRTUAL_GALLERY_OVERSCAN_ROWS;
    const gridTop = grid.getBoundingClientRect().top + window.scrollY;
    const viewportTop = Math.max(0, window.scrollY - gridTop);
    const viewportHeight = Math.max(window.innerHeight || document.documentElement.clientHeight || 0, rowHeight);
    const viewportBottom = viewportTop + viewportHeight;
    const startRow = Math.min(
      totalRows - 1,
      Math.max(0, Math.floor((viewportTop - overscanPixels) / rowHeight))
    );
    const endRow = Math.max(
      startRow,
      Math.min(totalRows - 1, Math.floor((viewportBottom + overscanPixels) / rowHeight))
    );
    const startIndex = startRow * columnCount;
    const endIndex = Math.min(images.length, (endRow + 1) * columnCount);

    if (!force
      && virtualGalleryState.columnCount === columnCount
      && virtualGalleryState.startIndex === startIndex
      && virtualGalleryState.endIndex === endIndex) {
      return;
    }

    virtualGalleryState.columnCount = columnCount;
    virtualGalleryState.startIndex = startIndex;
    virtualGalleryState.endIndex = endIndex;

    const existingItemsByFilePath = new Map();
    grid.querySelectorAll('.gallery-item').forEach((item) => {
      if (!(item instanceof HTMLElement)) {
        return;
      }

      const filePath = String(item.dataset.filePath ?? '');
      if (filePath) {
        existingItemsByFilePath.set(filePath, item);
      }
    });

    const fragment = document.createDocumentFragment();
    const topPadding = startRow * rowHeight;

    for (let visibleIndex = startIndex; visibleIndex < endIndex; visibleIndex += 1) {
      const entry = images[visibleIndex];
      if (!entry) {
        continue;
      }

      const filePath = String(entry.img?.filePath ?? '');
      const existingItem = filePath ? existingItemsByFilePath.get(filePath) : undefined;
      const nextItem = existingItem instanceof HTMLElement
        ? existingItem
        : createGalleryItemElement(entry.img, entry.index);

      if (!(nextItem instanceof HTMLElement)) {
        continue;
      }

      patchGalleryItemElement(nextItem, entry.img, entry.index);
      nextItem.classList.toggle('is-selected', selectedIndexes.includes(entry.index));
      fragment.appendChild(nextItem);
    }

    const renderedRows = Math.max(1, Math.ceil((endIndex - startIndex) / columnCount));
    const rowsAfterWindow = Math.max(0, totalRows - startRow - renderedRows);
    const bottomPadding = rowsAfterWindow * rowHeight;
    grid.style.paddingTop = `${String(Math.max(0, topPadding))}px`;
    grid.style.paddingBottom = `${String(Math.max(0, bottomPadding))}px`;
    grid.replaceChildren(fragment);
    applyThumbSizeToGrid();
    loadVisibleVirtualGalleryImages(grid);

    const firstRenderedItem = grid.querySelector('.gallery-item');
    if (firstRenderedItem instanceof HTMLElement) {
      const { rowGap } = getGalleryGridGapMetrics(grid);
      const measuredRowHeight = Math.max(1, firstRenderedItem.offsetHeight + rowGap);
      if (!hasMeasuredRowHeight) {
        virtualGalleryState.rowHeight = measuredRowHeight;
        scheduleVirtualWindowRender(true);
      }
    }

    initializeLazyGalleryImages();
    scheduleNearbyRowPreload();
    syncSelectionClasses();
    scheduleNavigationOrderSync();
  }

  /**
   * Checks whether a tile is inside the viewport buffer.
   * @param {HTMLElement} element Target DOM element.
   * @param {number} [margin=LAZY_IMAGE_PRELOAD_MARGIN_PX] Viewport preload margin in pixels.
   * @returns {boolean} True when the element is near the viewport.
   */
  function isElementNearViewport(element, margin = LAZY_IMAGE_PRELOAD_MARGIN_PX) {
    const rect = element.getBoundingClientRect();
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    return rect.bottom >= -margin && rect.top <= viewportHeight + margin;
  }

  /**
   * Loads a thumbnail immediately when its tile is near the viewport.
   * @param {HTMLImageElement} imageElement Thumbnail image element.
   */
  function loadGalleryImageIfNearViewport(imageElement) {
    if (!(imageElement instanceof HTMLImageElement)) return;
    const container = imageElement.closest('.gallery-item, .gallery-thumb');
    if (!(container instanceof HTMLElement)) return;
    if (!isElementNearViewport(container)) return;
    loadGalleryImage(imageElement);
  }

  /**
   * Preloads all thumbnails around the viewport using real tile positions.
   */
  function preloadNearbyGalleryRows() {
    const images = document.querySelectorAll('.gallery-thumb img[data-src]');
    images.forEach((image) => {
      if (image instanceof HTMLImageElement) {
        loadGalleryImageIfNearViewport(image);
      }
    });
  }

  /**
   * Schedules row-based preloading on the next animation frame.
   */
  function scheduleNearbyRowPreload() {
    if (scheduledRowPreload) return;
    scheduledRowPreload = window.requestAnimationFrame(() => {
      scheduledRowPreload = 0;
      preloadNearbyGalleryRows();
    });
  }

  /**
   * Persists the current scroll position at most once per animation frame.
   */
  function scheduleScrollPositionSave() {
    if (scheduledScrollSave) return;
    scheduledScrollSave = window.requestAnimationFrame(() => {
      scheduledScrollSave = 0;
      localStorage.setItem(scrollKey, String(window.scrollY));
    });
  }

  /**
   * Marks a thumbnail as loaded.
   * @param {Event} event Event payload.
   */
  function handleLazyImageLoad(event) {
    const imageElement = event.target;
    if (!(imageElement instanceof HTMLImageElement)) return;
    const source = imageElement.dataset.src || imageElement.currentSrc || imageElement.src;
    if (source) {
      loadedImageSources.add(source);
    }
    imageElement.dataset.loaded = 'true';
    imageElement.classList.add('is-loaded');
  }

  /**
   * Restores a placeholder if a thumbnail fails to load.
   * @param {Event} event Event payload.
   */
  function handleLazyImageError(event) {
    const imageElement = event.target;
    if (!(imageElement instanceof HTMLImageElement)) return;
    imageElement.dataset.loaded = 'false';
    imageElement.classList.remove('is-loaded');
    imageElement.src = EMPTY_IMAGE_SRC;
  }

  /**
   * Synchronizes the DOM state of a thumbnail that may already be loaded.
   * This is important when virtualized tiles are recreated while the browser
   * already has the underlying thumbnail resource available.
   *
   * @param {HTMLImageElement} imageElement Thumbnail image element.
   * @returns {boolean} True when the thumbnail is confirmed as loaded.
   */
  function syncLoadedGalleryImageState(imageElement) {
    if (!(imageElement instanceof HTMLImageElement)) {
      return false;
    }

    const expectedSource = imageElement.dataset.src || '';
    const currentSource = imageElement.currentSrc || imageElement.src || '';
    if (!expectedSource || currentSource !== expectedSource || !imageElement.complete || imageElement.naturalWidth <= 0) {
      return false;
    }

    loadedImageSources.add(expectedSource);
    imageElement.dataset.loaded = 'true';
    imageElement.classList.add('is-loaded');
    return true;
  }

  /**
   * Loads a thumbnail when it enters the viewport buffer.
   * @param {HTMLImageElement} imageElement Thumbnail image element.
   */
  function loadGalleryImage(imageElement) {
    if (!(imageElement instanceof HTMLImageElement)) return;
    const imageSrc = imageElement.dataset.src;
    if (!imageSrc || imageElement.dataset.loaded === 'true') return;
    if (syncLoadedGalleryImageState(imageElement)) return;
    if (imageElement.dataset.loaded === 'pending' && (imageElement.currentSrc || imageElement.src || '') === imageSrc) {
      return;
    }
    imageElement.dataset.loaded = 'pending';
    imageElement.loading = 'eager';
    imageElement.fetchPriority = 'high';
    imageElement.addEventListener('load', handleLazyImageLoad, { once: true });
    imageElement.addEventListener('error', handleLazyImageError, { once: true });
    if ((imageElement.currentSrc || imageElement.src || '') !== imageSrc) {
      imageElement.src = imageSrc;
    }
  }

  /**
   * Enables viewport-based thumbnail loading with a preload buffer.
   */
  function initializeLazyGalleryImages() {
    preloadNearbyGalleryRows();
  }

  /**
   * Eagerly loads thumbnails for the currently rendered virtual gallery window.
   * Visible virtual tiles are already a bounded subset, so they should not wait
   * for an additional viewport proximity pass after a full window rebuild.
   *
   * @param {HTMLElement} grid Gallery grid container.
   */
  function loadVisibleVirtualGalleryImages(grid) {
    if (!(grid instanceof HTMLElement)) {
      return;
    }

    grid.querySelectorAll('.gallery-thumb img[data-src]').forEach((image) => {
      if (image instanceof HTMLImageElement) {
        loadGalleryImage(image);
      }
    });
  }

  /**
   * Formats image dimensions for gallery badges.
   * @param {{ width?: number; height?: number }} imageLike Image-like metadata object.
   * @returns {string} A `WIDTHxHEIGHT` label, or `N/A` when unavailable.
   */
  function formatImageDimensions(imageLike) {
    if (typeof imageLike?.width === 'number'
      && typeof imageLike?.height === 'number'
      && imageLike.width > 0
      && imageLike.height > 0
      && !isNaN(imageLike.width)
      && !isNaN(imageLike.height)) {
      return `${imageLike.width}×${imageLike.height}`;
    }

    return 'N/A';
  }
  /**
   * Formats a file size in bytes to a human-readable string.
   * @param {number} size File size in bytes.
   * @returns {string} The formatted size string.
   */
  function formatFileSize(size) {
    if (typeof size !== 'number' || isNaN(size) || size < 0) return 'N/A';
    if (size < 1024) return `${size} bytes`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(2)} MB`;
    return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  /**
   * Formats a file modified timestamp to a compact French date-time string.
   * @param {number} mtimeMs Last modified timestamp in milliseconds.
   * @returns {string} The formatted date-time string.
   */
  function formatModifiedDate(mtimeMs) {
    if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs) || mtimeMs <= 0) {
      return 'N/A';
    }

    const modifiedDate = new Date(mtimeMs);
    if (Number.isNaN(modifiedDate.getTime())) {
      return 'N/A';
    }

    return modifiedDate.toLocaleString('fr-FR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  /**
   * Keeps selected indexes in sync with the current gallery content.
   * @param {number[]} indexes Gallery indexes to process.
   * @returns {number[]} The sanitized selected indexes.
   */
  function sanitizeSelectedIndexes(indexes) {
    return Array.from(new Set(
      indexes.filter((index) => Number.isInteger(index) && index >= 0 && index < galleryImages.length)
    )).sort((left, right) => left - right);
  }

  /**
   * Returns currently visible gallery indexes in their rendered order.
   * @returns {number[]} The currently visible indexes.
   */
  function getVisibleGalleryIndexes() {
    if (virtualGalleryState.enabled) {
      return currentRenderedOrderIndexes.slice();
    }

    return Array.from(document.querySelectorAll('.gallery-item'))
      .map((element) => {
        if (!(element instanceof HTMLElement)) {
          return -1;
        }
        return parseInt(element.dataset.index ?? '-1', 10);
      })
      .filter((index) => Number.isInteger(index) && index >= 0);
  }

  /**
   * Finds the current filtered/sorted position for one gallery index.
   * @param {number} galleryIndex Gallery item index.
   * @returns {number} Position in current rendered order, or -1 when unavailable.
   */
  function getRenderedOrderPositionForGalleryIndex(galleryIndex) {
    if (!Number.isInteger(galleryIndex) || galleryIndex < 0) {
      return -1;
    }

    if (virtualGalleryState.enabled && Array.isArray(virtualGalleryState.images) && virtualGalleryState.images.length > 0) {
      return virtualGalleryState.images.findIndex((entry) => entry?.index === galleryIndex);
    }

    return currentRenderedOrderIndexes.indexOf(galleryIndex);
  }

  /**
   * Reveals one gallery item inside the virtualized window so it can be focused.
   * @param {number} galleryIndex Gallery item index.
   * @param {ScrollBehavior} [behavior='smooth'] Scroll animation.
   * @returns {boolean} True when the virtual window was adjusted.
   */
  function revealVirtualGalleryIndex(galleryIndex, behavior = 'smooth') {
    if (!virtualGalleryState.enabled || !(virtualGalleryState.grid instanceof HTMLElement)) {
      return false;
    }

    const itemPosition = getRenderedOrderPositionForGalleryIndex(galleryIndex);
    if (itemPosition < 0) {
      return false;
    }

    const columnCount = Math.max(1, virtualGalleryState.columnCount || getGalleryGridColumnCount(virtualGalleryState.grid));
    const rowHeight = Math.max(1, virtualGalleryState.rowHeight || estimateGalleryRowHeight());
    const targetRow = Math.floor(itemPosition / columnCount);
    const gridTop = virtualGalleryState.grid.getBoundingClientRect().top + window.scrollY;
    const viewportHeight = Math.max(window.innerHeight || document.documentElement.clientHeight || 0, rowHeight);
    const targetScrollY = Math.max(0, gridTop + (targetRow * rowHeight) - Math.max(0, (viewportHeight - rowHeight) / 2));

    virtualGalleryState.rowHeight = rowHeight;
    window.scrollTo({ top: targetScrollY, behavior });
    renderVirtualGalleryWindow(true);
    return true;
  }

  /**
   * Highlights and scrolls one gallery item into view.
   * @param {number} galleryIndex Gallery item index.
   */
  function focusGalleryItemByIndex(galleryIndex) {
    if (!Number.isInteger(galleryIndex) || galleryIndex < 0) {
      return;
    }

    let focusedItem = document.querySelector(`.gallery-item[data-index="${galleryIndex}"]`);
    if (!(focusedItem instanceof HTMLElement) && revealVirtualGalleryIndex(galleryIndex)) {
      focusedItem = document.querySelector(`.gallery-item[data-index="${galleryIndex}"]`);
    }

    if (focusedItem instanceof HTMLElement) {
      showToolbarClickHalo(focusedItem);
      focusedItem.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    }
  }

  /**
   * Selects the image displayed in Image Details.
   *
   * @param {string} filePath Image file path.
   */
  function selectDisplayedImage(filePath) {
    const index = galleryImages.findIndex((image) => image.filePath === filePath);
    if (index === -1) {
      return;
    }

    if (selectedIndexes.length !== 1 || selectedIndexes[0] !== index) {
      selectedIndexes = [index];
      selectionAnchorIndex = index;
      localStorage.setItem(window.selectionKey, JSON.stringify(selectedIndexes));
      syncSelectionClasses();
    }

    cursorPath = filePath;
    pendingRevealPath = filePath;
    if (document.visibilityState === 'visible') {
      scheduleDisplayedImageReveal();
    }
  }

  /**
   * Scrolls to the image displayed in Image Details, unless its tile is already visible.
   */
  function scheduleDisplayedImageReveal() {
    // A pending gallery refresh runs first, as it was scheduled before.
    window.requestAnimationFrame(() => {
      const index = galleryImages.findIndex((image) => image.filePath === pendingRevealPath);
      pendingRevealPath = '';
      if (index === -1) {
        return;
      }

      const findItem = () => document.querySelector(`.gallery-item[data-index="${String(index)}"]`);
      if (!findItem()) {
        revealVirtualGalleryIndex(index, 'instant');
      }
      const item = findItem();
      if (!item) {
        return;
      }

      const { top, bottom } = item.getBoundingClientRect();
      const headerBottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
      if (top < headerBottom || bottom > window.innerHeight) {
        item.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      localStorage.setItem(scrollKey, String(window.scrollY));
    });
  }

  /**
   * Indicates whether two image lists would display the same gallery.
   *
   * @param {any[]} left Gallery metadata array.
   * @param {any[]} right Gallery metadata array.
   * @returns {boolean} True when nothing displayed differs.
   */
  function areGalleryImagesEqual(left, right) {
    const keys = ['filePath', 'name', 'type', 'size', 'mtimeMs', 'sortMtimeMs', 'width', 'height', 'thumbUrl'];
    return left.length === right.length
      && left.every((image, index) => keys.every((key) => image[key] === right[index][key]));
  }

  /**
   * Replaces the gallery images, keeping the selection on the same files.
   *
   * @param {any[]} images New gallery metadata array.
   * @param {number} revision Host revision of these images.
   * @param {boolean} resetSelection Whether to clear the selection.
   */
  function setGalleryImages(images, revision, resetSelection) {
    closeImageContextMenu();
    // Images added or removed in the folder shift the indexes.
    const selectedPaths = new Set(selectedIndexes.map((index) => galleryImages[index]?.filePath));
    galleryImages = images;
    galleryRevision = revision;
    updateFolderDisplay();
    lastNavigationOrderSignature = '';
    syncGalleryLoadingProgressFromImages();
    selectedIndexes = resetSelection || selectedPaths.size === 0
      ? []
      : images.flatMap((image, index) => (selectedPaths.has(image.filePath) ? [index] : []));
    selectionAnchorIndex = selectedIndexes.length > 0 ? selectedIndexes[selectedIndexes.length - 1] : -1;
    localStorage.setItem(window.selectionKey, JSON.stringify(selectedIndexes));
  }

  /**
   * Shows the folder of each image only when some of them come from subfolders.
   */
  function updateFolderDisplay() {
    const hadFolders = hasFolders;
    hasFolders = galleryImages.some((image) => image.folder);
    if (hasFolders !== hadFolders) {
      document.body.classList.toggle('has-folders', hasFolders);
      // The height of the rows changes.
      virtualGalleryState.rowHeight = 0;
    }
  }

  /**
   * Applies images added or removed in the folder.
   *
   * @param {{ removedPaths: string[], added: Array<{ index: number, image: any }>, revision: number }} update
   *   Host update, with added images sorted by their final index.
   */
  function applyImageListUpdate({ removedPaths, added, revision }) {
    if (!galleryDataReceived) {
      // The full list requested on startup already includes this update.
      return;
    }

    if (revision !== galleryRevision + 1) {
      window.vscodeApi?.postMessage({ type: 'request-gallery-data', revision: galleryRevision });
      return;
    }

    const removed = new Set(removedPaths);
    const images = galleryImages.filter((image) => !removed.has(image.filePath));
    for (const { index, image } of added) {
      images.splice(index, 0, image);
    }
    setGalleryImages(images, revision, false);
    scheduleGalleryRefresh();
    scheduleNavigationOrderSync(true);
  }

  /**
   * Indicates whether the current rendered gallery slice still contains placeholder metadata.
   * Virtualization stays disabled in that state because progressive metadata updates combined
   * with scroll-driven window recycling can leave visible tiles stuck on placeholders.
   *
   * @param {Array<{ img: any, index: number }>} images Current filtered and sorted gallery items.
   * @returns {boolean} True when at least one visible gallery item still has pending metadata.
   */
  function hasPendingGalleryMetadata(images) {
    return Array.isArray(images) && images.some(({ img }) => isMetadataPending(img));
  }

  /**
   * Indicates whether row virtualization can safely be enabled for the current gallery view.
   *
   * @param {Array<{ img: any, index: number }>} images Current filtered and sorted gallery items.
   * @returns {boolean} True when virtualization should be active.
   */
  function shouldEnableVirtualGallery(images) {
    return Array.isArray(images)
      && images.length >= LARGE_GALLERY_RENDER_THRESHOLD
      && !hasPendingGalleryMetadata(images);
  }

  /**
   * Counts how many removed indexes are smaller than the provided index.
   * @param {number[]} sortedRemovedIndexes Ascending removed indexes.
   * @param {number} targetIndex Original gallery index.
   * @returns {number} Number of removed indexes before the target index.
   */
  function countRemovedIndexesBefore(sortedRemovedIndexes, targetIndex) {
    let low = 0;
    let high = sortedRemovedIndexes.length;

    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (sortedRemovedIndexes[middle] < targetIndex) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    return low;
  }

  /**
   * Returns current gallery indexes in active filtered/sorted order.
   * @returns {number[]} The sorted gallery indexes.
   */
  function getSortedGalleryIndexes() {
    if (currentRenderedOrderIndexes.length > 0) {
      return currentRenderedOrderIndexes.slice();
    }

    return getFilteredSortedImages()
      .map(({ index }) => index)
      .filter((index) => Number.isInteger(index) && index >= 0);
  }

  /**
   * Posts the current rendered navigation order to the extension host.
   * @param {boolean} [force=false] When true, forces synchronization even if unchanged.
   */
  function postNavigationOrderToHost(force = false) {
    if (!window.vscodeApi || typeof window.vscodeApi.postMessage !== 'function') {
      return;
    }

    const navigationOrderIndexes = getSortedGalleryIndexes();
    const signature = navigationOrderIndexes.join(',');
    if (!force && signature === lastNavigationOrderSignature) {
      return;
    }

    lastNavigationOrderSignature = signature;
    window.vscodeApi.postMessage({
      type: 'update-navigation-order',
      navigationOrderIndexes
    });
  }

  /**
   * Schedules one navigation-order sync message in the next frame.
   * @param {boolean} [force=false] When true, forces synchronization even if unchanged.
   */
  function scheduleNavigationOrderSync(force = false) {
    if (force) {
      lastNavigationOrderSignature = '';
    }

    if (scheduledNavigationOrderSync) {
      return;
    }

    scheduledNavigationOrderSync = window.requestAnimationFrame(() => {
      scheduledNavigationOrderSync = 0;
      postNavigationOrderToHost(force);
    });
  }

  /**
   * Computes the inclusive range between two indexes using current rendered order.
   * @param {number} anchorIndex Range anchor index.
   * @param {number} targetIndex Range target index.
   * @returns {number[]} The computed inclusive index range.
   */
  function getVisibleRangeSelection(anchorIndex, targetIndex) {
    const visibleIndexes = getVisibleGalleryIndexes();
    const anchorPosition = visibleIndexes.indexOf(anchorIndex);
    const targetPosition = visibleIndexes.indexOf(targetIndex);

    if (anchorPosition < 0 || targetPosition < 0) {
      return [targetIndex];
    }

    const start = Math.min(anchorPosition, targetPosition);
    const end = Math.max(anchorPosition, targetPosition);
    return visibleIndexes.slice(start, end + 1);
  }

  /**
   * Resolves a metadata update to the current gallery index, even after deletions.
   * @param {number} index Gallery item index.
   * @param {any} meta Metadata payload to apply.
   * @returns {number} The resolved gallery index, or -1 when not found.
   */
  function resolveMetaUpdateIndex(index, meta) {
    if (Number.isInteger(index)
      && index >= 0
      && index < galleryImages.length
      && (!meta?.filePath || galleryImages[index]?.filePath === meta.filePath)) {
      return index;
    }

    const filePath = typeof meta?.filePath === 'string' ? meta.filePath : '';
    if (!filePath) {
      return -1;
    }

    return galleryImages.findIndex((image) => image?.filePath === filePath);
  }

  /**
   * Removes deleted items from the in-memory gallery immediately.
   * @param {number[]} indexes Gallery indexes to process.
   */
  function removeImagesFromGallery(indexes) {
    const sortedIndexesToRemove = sanitizeSelectedIndexes(indexes);
    if (sortedIndexesToRemove.length === 0) {
      return;
    }

    const indexesToRemove = new Set(sortedIndexesToRemove);
    const grid = document.querySelector('.gallery-grid');
    galleryImages = galleryImages.filter((_, index) => !indexesToRemove.has(index));
    selectedIndexes = [];
    selectionAnchorIndex = -1;
    localStorage.setItem(window.selectionKey, JSON.stringify(selectedIndexes));

    currentRenderedOrderIndexes = currentRenderedOrderIndexes
      .filter((index) => !indexesToRemove.has(index))
      .map((index) => index - countRemovedIndexesBefore(sortedIndexesToRemove, index));

    buildGalleryMenu();

    if (virtualGalleryState.enabled || galleryImages.length >= LARGE_GALLERY_RENDER_THRESHOLD) {
      renderGallery();
      updateSelectionToolbar();
      return;
    }

    if (!(grid instanceof HTMLElement)) {
      renderGallery();
      updateSelectionToolbar();
      return;
    }

    const renderedItems = Array.from(grid.querySelectorAll('.gallery-item'));
    for (const item of renderedItems) {
      if (!(item instanceof HTMLElement)) {
        continue;
      }

      const previousIndex = parseInt(item.dataset.index ?? '-1', 10);
      if (!Number.isInteger(previousIndex) || previousIndex < 0) {
        continue;
      }

      if (indexesToRemove.has(previousIndex)) {
        item.remove();
        continue;
      }

      const nextIndex = previousIndex - countRemovedIndexesBefore(sortedIndexesToRemove, previousIndex);
      item.dataset.index = String(nextIndex);
    }

    const remainingVisibleCount = grid.querySelectorAll('.gallery-item').length;
    if (remainingVisibleCount === 0) {
      grid.innerHTML = buildGalleryEmptyStateMarkup(galleryImages.length > 0);
      applyThumbSizeToGrid();
    }

    updateGalleryCount(remainingVisibleCount, galleryImages.length);
    syncSelectionClasses();
    syncGalleryLoadingProgressFromImages();
    scheduleNavigationOrderSync(true);
  }

  /**
   * Removes the currently selected images from the gallery and notifies the extension.
   * @param {number[]} indexes Gallery indexes to process.
   */
  function deleteSelectedImages(indexes) {
    const indexesToRemove = sanitizeSelectedIndexes(indexes);
    if (indexesToRemove.length === 0) {
      return;
    }

    // Resolve paths first: indexes shift as soon as the tiles are removed.
    const filePaths = indexesToRemove.map((index) => galleryImages[index].filePath);
    const revision = galleryRevision;
    removeImagesFromGallery(indexesToRemove);
    // The host also counts this deletion as one revision.
    galleryRevision += 1;
    if (window.vscodeApi && typeof window.vscodeApi.postMessage === 'function') {
      window.vscodeApi.postMessage({ type: 'remove-image', filePaths, revision });
    }
  }

  /**
   * Deletes the current selection using the same optimistic flow as the toolbar button.
   * A short dedupe window avoids double-processing of repeated requests.
   * @returns {boolean} True when a deletion was scheduled.
   */
  function deleteCurrentSelection() {
    if (sanitizeSelectedIndexes(selectedIndexes).length === 0) {
      return false;
    }

    const now = Date.now();
    if (now - lastDeleteSelectionRequestAt < 250) {
      return true;
    }

    lastDeleteSelectionRequestAt = now;
    window.requestAnimationFrame(() => {
      // Read the selection now: its indexes may have changed since the request.
      deleteSelectedImages(selectedIndexes);
    });
    return true;
  }

  /**
   * Opens the selected images in the requested comparison mode.
   * @param {'split' | 'side-by-side'} mode Requested comparison mode.
   */
  function startComparisonForSelectedImages(mode) {
    const indexesToCompare = getOrderedSelectedIndexes();
    if (indexesToCompare.length !== 2) {
      updateSelectionToolbar();
      return;
    }

    if (window.vscodeApi && typeof window.vscodeApi.postMessage === 'function') {
      window.vscodeApi.postMessage({
        type: 'compare-images',
        indexes: indexesToCompare,
        mode: mode === 'side-by-side' ? 'side-by-side' : 'split'
      });
    }
  }

  /**
   * Applies the current thumbnail size to the gallery grid.
   */
  function applyThumbSizeToGrid() {
    const grid = document.querySelector('.gallery-grid');
    if (!(grid instanceof HTMLElement)) return;

    grid.style.setProperty('--thumb-size', `${String(currentThumbSize)}px`);
  }

  /**
   * Drops images hidden by the current filters from the selection, so that actions such as
   * delete only ever apply to images the user can see.
   */
  function deselectHiddenImages() {
    if (selectedIndexes.length === 0) {
      return;
    }

    const visibleIndexes = new Set(currentRenderedOrderIndexes);
    selectedIndexes = selectedIndexes.filter((index) => visibleIndexes.has(index));
    if (!visibleIndexes.has(selectionAnchorIndex)) {
      selectionAnchorIndex = -1;
    }
    localStorage.setItem(window.selectionKey, JSON.stringify(selectedIndexes));
    updateSelectionToolbar();
  }

  /**
   * Renders the gallery grid with current filters and sort.
   */
  function renderGallery() {
    const grid = document.querySelector('.gallery-grid');
    if (!grid) return;

    cancelVirtualWindowRender();

    const images = getFilteredSortedImages();
    currentRenderedOrderIndexes = images.map(({ index }) => index);
    updateGalleryCount(images.length, galleryImages.length);
    deselectHiddenImages();

    virtualGalleryState.enabled = shouldEnableVirtualGallery(images);
    virtualGalleryState.grid = virtualGalleryState.enabled && grid instanceof HTMLElement ? grid : null;
    virtualGalleryState.images = virtualGalleryState.enabled ? images : [];
    if (!virtualGalleryState.enabled) {
      virtualGalleryState.columnCount = 1;
      virtualGalleryState.rowHeight = 0;
      virtualGalleryState.startIndex = -1;
      virtualGalleryState.endIndex = -1;
      if (grid instanceof HTMLElement) {
        grid.style.paddingTop = '0px';
        grid.style.paddingBottom = '0px';
      }
    }

    if (galleryImages.length === 0) {
      grid.innerHTML = galleryDataReceived ? buildGalleryEmptyStateMarkup(false) : '';
      applyThumbSizeToGrid();
      scheduleNavigationOrderSync();
      return;
    }

    if (images.length === 0) {
      grid.innerHTML = buildGalleryEmptyStateMarkup(true);
      applyThumbSizeToGrid();
      scheduleNavigationOrderSync();
      return;
    }

    if (virtualGalleryState.enabled) {
      renderVirtualGalleryWindow(true);
    } else {
      reconcileGalleryGrid(grid, images);
      applyThumbSizeToGrid();
    }

    const savedScrollY = parseInt(localStorage.getItem(scrollKey) || '', 10);
    if (!isNaN(savedScrollY) && savedScrollY > 0) {
      window.scrollTo(0, savedScrollY);
    }

    window.requestAnimationFrame(() => {
      if (virtualGalleryState.enabled) {
        updateSelectionToolbar();
        scheduleVirtualWindowRender(true);
        return;
      }

      initializeLazyGalleryImages();
      scheduleNearbyRowPreload();
      syncSelectionClasses();
      scheduleNavigationOrderSync();
    });
  }

  /**
   * Builds the choices of subfolder depth, including the current one.
   * @returns {string} HTML options.
   */
  function buildSubfolderDepthOptions() {
    const depths = [0, 1, 2, 3, 4, 5];
    if (subfolderDepth > depths.length - 1) {
      depths.push(subfolderDepth);
    }
    return [...depths, -1].map((depth) => {
      const label = depth === -1 ? 'All levels' : depth === 0 ? 'None' : `${String(depth)} level${depth === 1 ? '' : 's'}`;
      return `<option value="${String(depth)}"${depth === subfolderDepth ? ' selected' : ''}>${label}</option>`;
    }).join('');
  }

  /**
  * Builds and attaches the gallery menu (sort/filter/search controls).
   */
  function buildGalleryMenu() {
    const header = document.querySelector('.gallery-header');
    if (!header) return;
    const availableTypes = Array.from(
      new Set(
        galleryImages
          .map((img) => getImageTypeKey(img))
          .filter(Boolean)
      )
    ).sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base', numeric: true }));

    // Keep the current menu when its content is unchanged, so the user can go on typing or filtering.
    const typesKey = [hasFolders, ...availableTypes].join('|');
    const oldMenu = header.querySelector('.gallery-menu');
    if (oldMenu instanceof HTMLElement && oldMenu.dataset.types === typesKey) {
      return;
    }

    const oldSearchInput = document.activeElement?.id === 'gallery-search-input' ? document.activeElement : null;
    const searchCaret = oldSearchInput instanceof HTMLInputElement ? oldSearchInput.selectionStart : null;
    oldMenu?.remove();

    currentFilterTypes = normalizeTypeFilters(
      currentFilterTypes.filter((type) => availableTypes.includes(type))
    );
    persistGalleryState();

    const isShowingAllTypes = !hasActiveTypeFilters();
    const filterSummaryLabel = getTypeFilterSummaryLabel(availableTypes);
    const typeFiltersMarkup = availableTypes.length > 0
      ? availableTypes.map((type) => {
        const isActive = currentFilterTypes.includes(type);
        return `
          <label class="gallery-type-filter-option">
            <input type="checkbox" data-type="${escapeHtml(type)}" ${isActive ? 'checked' : ''} />
            <span>${escapeHtml(type.toUpperCase())}</span>
          </label>`;
      }).join('')
      : '<div class="gallery-type-filter-empty">No file types available</div>';

    const menu = document.createElement('div');
    menu.className = 'gallery-menu';
    menu.dataset.types = typesKey;
    menu.setAttribute('role', 'toolbar');
    menu.setAttribute('aria-label', 'Gallery filters and sorting');
    menu.innerHTML = `
      <div class="gallery-menu-group">
        <label class="gallery-menu-field gallery-menu-field-select">
          <span class="gallery-menu-label">Subfolders</span>
          <select id="subfolder-depth" title="Subfolder levels displayed">${buildSubfolderDepthOptions()}</select>
        </label>
        <label class="gallery-menu-field gallery-menu-field-search">
          <span class="gallery-menu-label">Search</span>
          <input
            id="gallery-search-input"
            class="gallery-menu-search-input"
            type="search"
            value="${escapeHtml(currentSearchQuery)}"
            placeholder="name:warm type:png width>1000"
            spellcheck="false"
            aria-label="Search images with text or structured filters"
            title="Examples: warm, type:png, name:warm, width>1000, height<=512${hasFolders ? ', folder:icons' : ''}"
          />
        </label>
        <label class="gallery-menu-field gallery-menu-field-select">
          <span class="gallery-menu-label">Sort</span>
          <select id="sort-select">
            <option value="name">Name</option>
            <option value="type">Type</option>
            <option value="size">Size</option>
            <option value="dimensions">Dimensions</option>
            <option value="date">Date</option>
            ${hasFolders || currentSort === 'folder' ? '<option value="folder">Folder</option>' : ''}
          </select>
        </label>
        <label class="gallery-menu-field gallery-menu-field-select">
          <span class="gallery-menu-label">Order</span>
          <select id="sort-order-select">
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
        </label>
        <div class="gallery-menu-field gallery-menu-field-filter">
          <span class="gallery-menu-label">Types</span>
          <details class="gallery-type-filter-dropdown">
            <summary id="filter-type-summary" class="gallery-type-filter-summary" aria-label="Filter by file type">${escapeHtml(filterSummaryLabel)}</summary>
            <div id="filter-type-group" class="gallery-type-filter-panel" role="group" aria-label="Filter by type">
              <label class="gallery-type-filter-option gallery-type-filter-option-all">
                <input id="filter-type-all" type="checkbox" ${isShowingAllTypes ? 'checked' : ''} />
                <span>All types</span>
              </label>
              ${typeFiltersMarkup}
            </div>
          </details>
        </div>
      </div>
    `;
    header.appendChild(menu);

    const depthSelect = menu.querySelector('#subfolder-depth');
    const sortSelect = menu.querySelector('#sort-select');
    const sortOrderSelect = menu.querySelector('#sort-order-select');
    const searchInput = menu.querySelector('#gallery-search-input');
    const typeFilterSummary = menu.querySelector('#filter-type-summary');
    const typeFilterAllInput = menu.querySelector('#filter-type-all');
    const typeFilterInputs = Array.from(menu.querySelectorAll('.gallery-type-filter-option input[type="checkbox"][data-type]'));
    if (!(sortSelect instanceof HTMLSelectElement)
      || !(searchInput instanceof HTMLInputElement)
      || !(sortOrderSelect instanceof HTMLSelectElement)) {
      return;
    }

    /**
     * Refreshes the compact type-filter label shown in the gallery menu header.
     */
    const updateTypeFilterSummary = () => {
      if (!(typeFilterSummary instanceof HTMLElement)) {
        return;
      }

      const nextLabel = getTypeFilterSummaryLabel(availableTypes);
      typeFilterSummary.textContent = nextLabel;
      typeFilterSummary.title = nextLabel;
    };

    sortSelect.value = currentSort;
    sortOrderSelect.value = currentSortOrder;
    updateTypeFilterSummary();

    [depthSelect, searchInput, sortSelect, sortOrderSelect, typeFilterSummary, typeFilterAllInput, ...typeFilterInputs].forEach((controlElement) => {
      if (!(controlElement instanceof HTMLElement)) return;
      controlElement.addEventListener('pointerdown', () => {
        showToolbarClickHalo(controlElement);
      }, { passive: true });
    });

    if (searchCaret !== null) {
      searchInput.focus();
      searchInput.setSelectionRange(searchCaret, searchCaret);
    }

    depthSelect?.addEventListener('change', () => {
      // The page is loaded again with other images: stored indexes and position would be wrong.
      localStorage.removeItem(window.selectionKey);
      localStorage.removeItem(scrollKey);
      updateGalleryLoadingProgress({ active: true, completed: 0, total: 1, label: 'Reading folders...' });
      window.vscodeApi?.postMessage({ type: 'set-subfolder-depth', value: Number(depthSelect.value) });
    });

    searchInput.addEventListener('input', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement)) return;
      currentSearchQuery = normalizeSearchQuery(target.value);
      currentSearchMatchers = buildSearchMatchers(currentSearchQuery);
      persistGalleryState();
      renderGallery();
    });

    sortSelect.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLSelectElement)) return;
      showToolbarClickHalo(target);
      currentSort = target.value;
      persistGalleryState();
      renderGallery();
    }, { passive: true });
    sortOrderSelect.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLSelectElement)) return;
      showToolbarClickHalo(target);
      currentSortOrder = target.value;
      persistGalleryState();
      renderGallery();
    }, { passive: true });

    if (typeFilterAllInput instanceof HTMLInputElement) {
      typeFilterAllInput.addEventListener('change', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLInputElement)) return;

        if (!target.checked && !hasActiveTypeFilters()) {
          target.checked = true;
          return;
        }

        if (target.checked) {
          currentFilterTypes = [];
          updateTypeFilterSummary();
          persistGalleryState();
          renderGallery();
        }
      });
    }

    typeFilterInputs.forEach((input) => {
      if (!(input instanceof HTMLInputElement)) return;
      input.addEventListener('change', () => {
        currentFilterTypes = normalizeTypeFilters(
          typeFilterInputs
            .filter((candidate) => candidate instanceof HTMLInputElement && candidate.checked)
            .map((candidate) => String(candidate.dataset.type ?? ''))
        );

        if (typeFilterAllInput instanceof HTMLInputElement) {
          typeFilterAllInput.checked = currentFilterTypes.length === 0;
        }

        updateTypeFilterSummary();
        persistGalleryState();
        renderGallery();
      });
    });
  }

  /**
   * Handles selection of a gallery item (single or multi).
   * @param {HTMLElement} item Target gallery item element.
   * @param {{ ctrlPressed: boolean, shiftPressed: boolean }} modifiers
   */
  function selectItem(item, modifiers) {
    const index = parseInt(item.dataset.index ?? '-1', 10);
    if (index < 0) return;

    cursorPath = galleryImages[index]?.filePath ?? '';
    const ctrlPressed = modifiers?.ctrlPressed === true;
    const shiftPressed = modifiers?.shiftPressed === true;

    if (shiftPressed) {
      const fallbackAnchor = selectedIndexes.length > 0 ? selectedIndexes[selectedIndexes.length - 1] : index;
      const anchorIndex = selectionAnchorIndex >= 0 ? selectionAnchorIndex : fallbackAnchor;
      const rangeSelection = getVisibleRangeSelection(anchorIndex, index);
      selectedIndexes = ctrlPressed
        ? Array.from(new Set([...selectedIndexes, ...rangeSelection]))
        : rangeSelection;
      if (selectionAnchorIndex < 0) {
        selectionAnchorIndex = anchorIndex;
      }
    } else if (ctrlPressed) {
      if (selectedIndexes.includes(index)) {
        selectedIndexes = selectedIndexes.filter(i => i !== index);
      } else {
        selectedIndexes.push(index);
      }
      selectionAnchorIndex = index;
    } else {
      selectedIndexes = [index];
      selectionAnchorIndex = index;
    }
    syncSelectionClasses();
    if (selectedIndexes.includes(index)) {
      showToolbarClickHalo(item);
    }
    localStorage.setItem(window.selectionKey, JSON.stringify(selectedIndexes));
  }

  /**
   * Replaces the selection, and stores it.
   * @param {number[]} indexes Gallery indexes to select.
   * @param {number} anchorIndex Image a range selection starts from.
   */
  function setSelection(indexes, anchorIndex) {
    selectedIndexes = indexes;
    selectionAnchorIndex = anchorIndex;
    localStorage.setItem(window.selectionKey, JSON.stringify(selectedIndexes));
    syncSelectionClasses();
  }

  /**
   * Finds the image the keyboard moves from.
   * @returns {number} Position in the displayed order, or -1 when there is none.
   */
  function getCursorPosition() {
    const cursorPosition = currentRenderedOrderIndexes.findIndex((index) => galleryImages[index]?.filePath === cursorPath);
    return cursorPosition === -1 && selectedIndexes.length > 0
      ? currentRenderedOrderIndexes.indexOf(selectedIndexes[selectedIndexes.length - 1])
      : cursorPosition;
  }

  /**
   * Returns the bottom of the toolbar, which stays above the images.
   * @returns {number} Position in the viewport.
   */
  function getHeaderBottom() {
    return document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
  }

  /**
   * Computes where a navigation key leads.
   * @param {string} key Pressed key.
   * @param {number} position Current position in the displayed order.
   * @returns {number} New position, equal to the current one when there is no image in this direction.
   */
  function getNavigationTarget(key, position) {
    const items = Array.from(document.querySelectorAll('.gallery-item'));
    const lastPosition = currentRenderedOrderIndexes.length - 1;
    const firstTop = items[0].offsetTop;
    const nextRowStart = items.findIndex((item) => item.offsetTop !== firstTop);
    const columnCount = nextRowStart === -1 ? items.length : nextRowStart;
    const rowHeight = nextRowStart === -1 ? items[0].offsetHeight : items[nextRowStart].offsetTop - firstTop;
    const pageSize = Math.max(1, Math.floor((window.innerHeight - getHeaderBottom()) / rowHeight)) * columnCount;
    const isOnLastRow = Math.floor(position / columnCount) === Math.floor(lastPosition / columnCount);
    switch (key) {
      case 'ArrowLeft':
        return Math.max(0, position - 1);
      case 'ArrowRight':
        return Math.min(lastPosition, position + 1);
      case 'ArrowUp':
        return position >= columnCount ? position - columnCount : position;
      case 'ArrowDown':
        return isOnLastRow ? position : Math.min(lastPosition, position + columnCount);
      case 'PageUp':
        return Math.max(0, position - pageSize);
      case 'PageDown':
        return Math.min(lastPosition, position + pageSize);
      case 'Home':
        return 0;
      default:
        return lastPosition;
    }
  }

  /**
   * Moves the selection with the keyboard.
   * @param {string} key Arrow key, Page Up, Page Down, Home or End.
   * @param {boolean} isExtending Whether to select every image from the anchor.
   */
  function moveSelection(key, isExtending) {
    if (currentRenderedOrderIndexes.length === 0) {
      return;
    }

    const position = getCursorPosition();
    let target;
    if (position === -1 && key !== 'Home' && key !== 'End') {
      // Start from what the user is looking at.
      const firstVisibleItem = Array.from(document.querySelectorAll('.gallery-item'))
        .find((item) => item.getBoundingClientRect().top >= getHeaderBottom());
      target = Math.max(0, currentRenderedOrderIndexes.indexOf(Number(firstVisibleItem?.dataset.index ?? -1)));
    } else {
      target = getNavigationTarget(key, position);
    }

    const index = currentRenderedOrderIndexes[target];
    cursorPath = galleryImages[index].filePath;
    const anchorPosition = isExtending ? currentRenderedOrderIndexes.indexOf(selectionAnchorIndex) : -1;
    if (anchorPosition === -1) {
      setSelection([index], index);
    } else {
      setSelection(
        currentRenderedOrderIndexes.slice(Math.min(anchorPosition, target), Math.max(anchorPosition, target) + 1),
        selectionAnchorIndex
      );
    }
    scrollToItem(index);
  }

  /**
   * Scrolls just enough to display an image entirely.
   * @param {number} index Gallery item index.
   */
  function scrollToItem(index) {
    const findItem = () => document.querySelector(`.gallery-item[data-index="${String(index)}"]`);
    if (!findItem()) {
      revealVirtualGalleryIndex(index, 'instant');
    }

    const margin = 8;
    const rect = findItem()?.getBoundingClientRect();
    const top = getHeaderBottom() + margin;
    if (rect && rect.top < top) {
      window.scrollBy({ top: rect.top - top, behavior: 'instant' });
    } else if (rect && rect.bottom > window.innerHeight - margin) {
      window.scrollBy({ top: Math.min(rect.bottom - window.innerHeight + margin, rect.top - top), behavior: 'instant' });
    }
  }

  /**
   * Opens an image in Image Details.
   * @param {number} index Gallery item index.
   */
  function openImage(index) {
    window.vscodeApi?.postMessage({ type: 'open-image', index, navigationOrderIndexes: getSortedGalleryIndexes() });
  }

  /**
   * Handles the keys that move in the gallery or act on the selection.
   * @param {KeyboardEvent} event Key press.
   * @returns {boolean} True when the key was used.
   */
  function handleGalleryKey(event) {
    const { key } = event;
    const hasControl = event.ctrlKey || event.metaKey;
    if (hasControl && !event.altKey && !event.shiftKey && key.toLowerCase() === 'a') {
      setSelection([...currentRenderedOrderIndexes], currentRenderedOrderIndexes[0] ?? -1);
      return true;
    }
    if (hasControl || event.altKey) {
      return false;
    }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(key)) {
      moveSelection(key, event.shiftKey);
      return true;
    }
    if (key === 'Enter' && selectedIndexes.length > 0 && !(event.target instanceof Element && event.target.closest('button, summary'))) {
      const cursorIndex = currentRenderedOrderIndexes[getCursorPosition()];
      openImage(selectedIndexes.includes(cursorIndex) ? cursorIndex : selectedIndexes[0]);
      return true;
    }
    if (key === 'F2' && selectedIndexes.length === 1) {
      window.vscodeApi?.postMessage({ type: 'rename-image', filePaths: [galleryImages[selectedIndexes[0]].filePath] });
      return true;
    }
    if (key === 'Escape') {
      const openFilter = document.querySelector('.gallery-type-filter-dropdown[open]');
      if (openFilter) {
        openFilter.open = false;
      } else {
        setSelection([], -1);
      }
      return true;
    }
    return false;
  }

  /**
   * Refreshes the gallery view (menu, grid, selection).
   */
  function refreshGalleryView() {
    buildGalleryMenu();
    renderGallery();
    const savedIndexes = JSON.parse(localStorage.getItem(window.selectionKey) || '[]');
    if (Array.isArray(savedIndexes)) {
      selectedIndexes = sanitizeSelectedIndexes(savedIndexes);
      selectionAnchorIndex = selectedIndexes.length > 0 ? selectedIndexes[selectedIndexes.length - 1] : -1;
      syncSelectionClasses();
    } else {
      selectionAnchorIndex = -1;
      updateSelectionToolbar();
    }
  }

  /**
   * Schedules a single gallery refresh in the next animation frame.
   */
  function scheduleGalleryRefresh() {
    if (scheduledGalleryRefresh) {
      return;
    }

    scheduledGalleryRefresh = window.requestAnimationFrame(() => {
      scheduledGalleryRefresh = 0;
      refreshGalleryView();
    });
  }

  /**
   * Applies metadata updates directly to an existing rendered card.
   * @param {number} index Gallery item index.
   * @param {any} meta Metadata payload to apply.
   */
  function patchRenderedItemMeta(index, meta) {
    const resolvedIndex = resolveMetaUpdateIndex(index, meta);
    if (resolvedIndex < 0) {
      return;
    }

    const item = document.querySelector(`.gallery-item[data-index="${resolvedIndex}"]`);
    if (!(item instanceof HTMLElement)) {
      return;
    }

    patchGalleryItemElement(item, galleryImages[resolvedIndex] || meta, resolvedIndex);
  }

  /**
   * Flushes queued metadata updates in one frame to avoid repeated sync layout work.
   */
  function flushPendingMetaUpdates() {
    scheduledMetaUpdateFlush = 0;
    if (pendingMetaUpdates.size === 0) {
      return;
    }

    let requiresFullRerender = false;
    const renderedIndexes = new Set(currentRenderedOrderIndexes);
    for (const { index, meta, previousName } of pendingMetaUpdates.values()) {
      const resolvedIndex = resolveMetaUpdateIndex(index, meta);
      if (resolvedIndex < 0) {
        continue;
      }

      // galleryImages[resolvedIndex] already includes metadata merged in enqueueMetaUpdate().
      // Re-applying the merge here is idempotent.
      galleryImages[resolvedIndex] = { ...galleryImages[resolvedIndex], ...meta };

      const itemRequiresFullRerender = currentSort !== 'name'
        || hasActiveTypeFilters()
        || renderedIndexes.has(resolvedIndex) !== matchesTextSearch(galleryImages[resolvedIndex])
        || (typeof meta.name === 'string' && meta.name !== (previousName ?? ''));

      if (itemRequiresFullRerender) {
        requiresFullRerender = true;
      }
    }

    const hasPendingMetadata = galleryImages.some((image) => isMetadataPending(image));
    const shouldDeferFullRerender = requiresFullRerender
      && galleryImages.length >= LARGE_GALLERY_RENDER_THRESHOLD
      && hasPendingMetadata;

    if (shouldDeferFullRerender) {
      for (const { index, meta } of pendingMetaUpdates.values()) {
        patchRenderedItemMeta(index, meta);
      }
      syncGalleryLoadingProgressFromImages();
      pendingMetaUpdates.clear();
      return;
    }

    if (requiresFullRerender) {
      renderGallery();
      syncGalleryLoadingProgressFromImages();
      pendingMetaUpdates.clear();
      return;
    }

    for (const { index, meta } of pendingMetaUpdates.values()) {
      patchRenderedItemMeta(index, meta);
    }
    syncGalleryLoadingProgressFromImages();
    pendingMetaUpdates.clear();
  }

  /**
   * Queues one metadata update and applies all pending updates on the next frame.
   * @param {number} index Gallery item index.
   * @param {any} meta Metadata payload to apply.
   */
  function enqueueMetaUpdate(index, meta) {
    const updateKey = typeof meta?.filePath === 'string' && meta.filePath
      ? meta.filePath
      : (galleryImages[index]?.filePath || String(index));

    // Capture the previous name before the eager merge for name-change detection in flush.
    const resolvedEagerIndex = resolveMetaUpdateIndex(index, meta);
    const previousName = resolvedEagerIndex >= 0
      ? String(galleryImages[resolvedEagerIndex]?.name ?? '')
      : '';

    pendingMetaUpdates.set(updateKey, { index, meta, previousName });

    // Eagerly merge metadata into galleryImages so that syncGalleryLoadingProgressFromImages()
    // can read the up-to-date type immediately, before the RAF flush fires.
    if (resolvedEagerIndex >= 0) {
      galleryImages[resolvedEagerIndex] = { ...galleryImages[resolvedEagerIndex], ...meta };
    }

    // Schedule progress update separately from the DOM flush, so progress updates fluidly
    // without being blocked by render work.
    scheduleProgressUpdate();

    if (scheduledMetaUpdateFlush) {
      return;
    }

    scheduledMetaUpdateFlush = window.requestAnimationFrame(() => {
      flushPendingMetaUpdates();
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    initializeThemeFromDom();
    refreshGalleryView();

    const thumbSizeSlider = document.getElementById('thumbnail-size');
    if (thumbSizeSlider instanceof HTMLInputElement) {
      Object.assign(thumbSizeSlider, { min: MIN_THUMB_SIZE, max: MAX_THUMB_SIZE, step: 1 });
      updateThumbSizeSlider();
      thumbSizeSlider.addEventListener('input', () => setThumbSize(Number(thumbSizeSlider.value)));
      // The arrow keys must move the selection again, instead of the slider.
      thumbSizeSlider.addEventListener('pointerup', () => thumbSizeSlider.blur());
    }

    const duplicateToggleButton = document.getElementById('duplicate-search-toggle-button');
    if (duplicateToggleButton instanceof HTMLButtonElement) {
      duplicateToggleButton.addEventListener('click', () => {
        showToolbarClickHalo(duplicateToggleButton);
        if (window.vscodeApi && typeof window.vscodeApi.postMessage === 'function') {
          window.vscodeApi.postMessage({ type: 'open-duplicate-panel' });
        }
      });
    }

    const compareSplitButton = document.getElementById('compare-selected-split-button');
    if (compareSplitButton instanceof HTMLButtonElement) {
      compareSplitButton.addEventListener('click', () => {
        showToolbarClickHalo(compareSplitButton);
        startComparisonForSelectedImages('split');
      });
    }

    const compareSideBySideButton = document.getElementById('compare-selected-side-by-side-button');
    if (compareSideBySideButton instanceof HTMLButtonElement) {
      compareSideBySideButton.addEventListener('click', () => {
        showToolbarClickHalo(compareSideBySideButton);
        startComparisonForSelectedImages('side-by-side');
      });
    }

    const deleteButton = document.getElementById('delete-selected-button');
    if (deleteButton instanceof HTMLButtonElement) {
      deleteButton.addEventListener('click', () => {
        showToolbarClickHalo(deleteButton);
        deleteCurrentSelection();
      });
    }

    if (window.vscodeApi && typeof window.vscodeApi.postMessage === 'function') {
      window.vscodeApi.postMessage({ type: 'request-gallery-data' });
    }
    window.addEventListener('scroll', () => {
      lastScrollAt = Date.now();
      scheduleScrollPositionSave();
      if (virtualGalleryState.enabled) {
        scheduleVirtualWindowRender();
      }
      scheduleNearbyRowPreload();
    }, { passive: true });
    window.addEventListener('resize', () => {
      if (virtualGalleryState.enabled) {
        virtualGalleryState.rowHeight = 0;
        scheduleVirtualWindowRender(true);
      }
      initializeLazyGalleryImages();
      scheduleNearbyRowPreload();
    }, { passive: true });
    window.addEventListener('beforeunload', () => {
      if (scheduledRowPreload) {
        window.cancelAnimationFrame(scheduledRowPreload);
        scheduledRowPreload = 0;
      }
      if (scheduledGalleryRefresh) {
        window.cancelAnimationFrame(scheduledGalleryRefresh);
        scheduledGalleryRefresh = 0;
      }
      if (scheduledMetaUpdateFlush) {
        window.cancelAnimationFrame(scheduledMetaUpdateFlush);
        scheduledMetaUpdateFlush = 0;
      }
      if (scheduledProgressUpdate) {
        window.cancelAnimationFrame(scheduledProgressUpdate);
        scheduledProgressUpdate = 0;
      }
      if (scheduledNavigationOrderSync) {
        window.cancelAnimationFrame(scheduledNavigationOrderSync);
        scheduledNavigationOrderSync = 0;
      }
      cancelVirtualWindowRender();
      if (scheduledScrollSave) {
        window.cancelAnimationFrame(scheduledScrollSave);
        scheduledScrollSave = 0;
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (virtualGalleryState.enabled) {
          scheduleVirtualWindowRender(true);
        }
        initializeLazyGalleryImages();
        scheduleNearbyRowPreload();
        if (pendingRevealPath) {
          scheduleDisplayedImageReveal();
        }
        if (window.vscodeApi && typeof window.vscodeApi.postMessage === 'function') {
          // The host only answers when this copy of the images is outdated.
          window.vscodeApi.postMessage({ type: 'request-gallery-data', revision: galleryRevision });
        }
      }
    });
  });

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'update-settings' && msg.settings && typeof msg.settings === 'object') {
      if (typeof msg.settings.themeAccentRgb === 'string') {
        applyThemeAccentRgb(msg.settings.themeAccentRgb);
      }
      return;
    }
    if (msg.type === 'gallery-data') {
      if (Array.isArray(msg.images)) {
        const shouldRefresh = !galleryDataReceived || !areGalleryImagesEqual(galleryImages, msg.images);
        galleryDataReceived = true;
        setGalleryImages(msg.images, msg.revision, msg.resetSelection === true);
        if (shouldRefresh) {
          if (document.readyState === 'complete' || document.readyState === 'interactive') {
            scheduleGalleryRefresh();
            scheduleNavigationOrderSync(true);
          } else {
            window.addEventListener('DOMContentLoaded', () => {
              scheduleGalleryRefresh();
              scheduleNavigationOrderSync(true);
            }, { once: true });
          }
        } else {
          updateGalleryCount(getVisibleGalleryIndexes().length, galleryImages.length);
          updateSelectionToolbar();
        }
      }
    }
    if (msg.type === 'select-image') {
      selectDisplayedImage(msg.filePath);
    }
    if (msg.type === 'image-source' && msg.filePath === pendingImageSource?.filePath) {
      pendingImageSource.resolve(msg.source);
      pendingImageSource = null;
    }
    if (msg.type === 'update-image-list') {
      applyImageListUpdate(msg);
    }
    if (msg.type === 'update-image-meta') {
      const { index, meta } = msg;
      if (typeof index !== 'number' || !meta) return;
      if (msg.revision === galleryRevision + 1) {
        galleryRevision = msg.revision;
      }
      enqueueMetaUpdate(index, meta);
    }
    if (msg.type === 'gallery-load-progress') {
      // Only use host progress when no images are known yet; once galleryImages is populated,
      // syncGalleryLoadingProgressFromImages() provides a more accurate real-time value.
      if (galleryImages.length === 0) {
        updateGalleryLoadingProgress(msg);
      }
    }
    if (msg.type === 'select-duplicate-files') {
      selectDuplicateFiles(msg);
    }
    if (msg.type === 'trigger-delete-selected') {
      deleteCurrentSelection();
    }
  });

  document.addEventListener('click', (event) => {
    if (Date.now() - lastScrollAt < 150) {
      return;
    }

    const target = event.target;
    if (!target || !(target instanceof Element)) return;

    const item = target.closest('.gallery-item');
    if (item instanceof HTMLElement) {
      selectItem(item, {
        ctrlPressed: event.ctrlKey || event.metaKey,
        shiftPressed: event.shiftKey
      });
      localStorage.setItem(scrollKey, String(window.scrollY));
    }
  }, { passive: true });

  document.addEventListener('dblclick', (event) => {
    const target = event.target;
    if (!target || !(target instanceof Element)) return;
    const item = target.closest('.gallery-item');
    let index = -1;
    if (item instanceof HTMLElement) {
      index = parseInt(item.dataset.index ?? '-1', 10);
    }
    if (index < 0 && selectedIndexes.length > 0) {
      index = selectedIndexes[0];
    }
    if (index >= 0) {
      openImage(index);
    }
  }, { passive: true });

  document.addEventListener('contextmenu', (event) => {
    const target = event.target;
    if (!target || !(target instanceof Element)) return;
    const item = target.closest('.gallery-item');
    if (item instanceof HTMLElement) {
      event.preventDefault();

      const idx = parseInt(item.dataset.index ?? '-1', 10);
      if (isNaN(idx) || idx < 0) return;

      if (!selectedIndexes.includes(idx)) {
        selectedIndexes = [idx];
        selectionAnchorIndex = idx;
        localStorage.setItem(window.selectionKey, JSON.stringify(selectedIndexes));
        syncSelectionClasses();
      }

      // Use paths: the folder may change while the menu is open.
      const filePaths = getOrderedSelectedIndexes().map((index) => galleryImages[index].filePath);
      const post = (type) => window.vscodeApi?.postMessage({ type, filePaths });
      const deleteEntry = {
        label: filePaths.length > 1 ? `Delete ${String(filePaths.length)} images` : 'Delete image',
        shortcut: 'Del',
        run: () => {
          const pathsToDelete = new Set(filePaths);
          deleteSelectedImages(galleryImages.flatMap((image, index) => (pathsToDelete.has(image.filePath) ? [index] : [])));
        }
      };
      showImageContextMenu(event, filePaths.length > 1
        ? [
          { label: `Copy ${String(filePaths.length)} paths`, run: () => post('copy-image-paths') },
          null,
          deleteEntry
        ]
        : [
          {
            label: 'Copy image',
            run: () => copyImageToClipboard(requestImageSource(filePaths[0]).then(loadImageForCopy), window.vscodeApi)
          },
          { label: 'Copy path', run: () => post('copy-image-paths') },
          { label: REVEAL_IMAGE_LABEL, run: () => post('reveal-image') },
          null,
          { label: 'Rename...', shortcut: 'F2', run: () => post('rename-image') },
          deleteEntry
        ]);
    }
  }, { passive: false });

  let isWheelZoomListenerActive = false;

  /**
   * Handles Ctrl/Cmd + wheel to resize gallery thumbnails.
   * @param {WheelEvent} event Event payload.
   */
  function handleWheelZoom(event) {
    if (!event.ctrlKey && !event.metaKey) return;
    if (event.cancelable) {
      event.preventDefault();
    }
    setThumbSize(currentThumbSize + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
  }

  /**
   * Enables the non-passive wheel zoom handler only when needed.
   */
  function enableWheelZoomListener() {
    if (isWheelZoomListenerActive) return;
    document.addEventListener('wheel', handleWheelZoom, { passive: false });
    isWheelZoomListenerActive = true;
  }

  /**
   * Disables the non-passive wheel zoom handler when modifier keys are released.
   */
  function disableWheelZoomListener() {
    if (!isWheelZoomListenerActive) return;
    document.removeEventListener('wheel', handleWheelZoom);
    isWheelZoomListenerActive = false;
  }

  /**
   * Indicates whether keyboard shortcuts should be ignored for an event target.
   * @param {EventTarget | null} target Event target element.
   * @returns {boolean} True when shortcuts must be ignored for the target.
   */
  function shouldIgnoreShortcutTarget(target) {
    if (!(target instanceof HTMLElement)) {
      return false;
    }

    return target.isContentEditable
      || target instanceof HTMLInputElement
      || target instanceof HTMLTextAreaElement
      || target instanceof HTMLSelectElement;
  }

  /**
   * Indicates whether a keyboard event corresponds to the Delete key.
   * @param {KeyboardEvent} event Event payload.
   * @returns {boolean} True when the event matches a delete shortcut.
   */
  function isDeleteShortcut(event) {
    const key = String(event.key ?? '').toLowerCase();
    const code = String(event.code ?? '').toLowerCase();
    return key === 'delete'
      || key === 'del'
      || key === 'suppr'
      || key === 'backspace'
      || code === 'delete'
      || code === 'backspace'
      || event.keyCode === 46
      || event.keyCode === 8;
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Control' || event.key === 'Meta') {
      enableWheelZoomListener();
    }
  }, { passive: true });

  document.addEventListener('keydown', (event) => {
    if (!shouldIgnoreShortcutTarget(event.target) && handleGalleryKey(event)) {
      event.preventDefault();
    }
  });

  window.addEventListener('keydown', (event) => {
    if (!isDeleteShortcut(event)) {
      return;
    }

    if (shouldIgnoreShortcutTarget(event.target)) {
      return;
    }

    const hasDeleted = deleteCurrentSelection();
    if (hasDeleted) {
      event.preventDefault();
    }
  }, true);

  document.addEventListener('keyup', (event) => {
    if ((event.key === 'Control' || event.key === 'Meta') && !event.ctrlKey && !event.metaKey) {
      disableWheelZoomListener();
    }
  }, { passive: true });

  window.addEventListener('blur', disableWheelZoomListener, { passive: true });

  /**
   * Changes the thumbnail size, keeping the same images on screen.
   * @param {number} size Requested size in pixels.
   */
  function setThumbSize(size) {
    currentThumbSize = Math.max(MIN_THUMB_SIZE, Math.min(MAX_THUMB_SIZE, size));
    localStorage.setItem(storageKey, String(currentThumbSize));
    updateThumbSizeSlider();

    const top = getHeaderBottom();
    const visibleItems = Array.from(document.querySelectorAll('.gallery-item')).filter((item) => {
      const rect = item.getBoundingClientRect();
      return rect.bottom > top && rect.top < window.innerHeight;
    });
    // Keep the same image across successive steps, otherwise the view would drift.
    const findItem = (index) => visibleItems.find((item) => Number(item.dataset.index) === index);
    const keptItem = findItem(resizeAnchorIndex) ?? visibleItems.find((item) => item.classList.contains('is-selected')) ?? visibleItems[0];
    const keptTop = keptItem?.getBoundingClientRect().top ?? 0;
    resizeAnchorIndex = Number(keptItem?.dataset.index ?? -1);

    applyThumbSizeToGrid();
    if (virtualGalleryState.enabled) {
      virtualGalleryState.rowHeight = 0;
      renderVirtualGalleryWindow(true);
      if (resizeAnchorIndex >= 0) {
        revealVirtualGalleryIndex(resizeAnchorIndex, 'instant');
      }
    }
    const resizedItem = document.querySelector(`.gallery-item[data-index="${String(resizeAnchorIndex)}"]`);
    if (resizedItem) {
      window.scrollBy({ top: resizedItem.getBoundingClientRect().top - keptTop, behavior: 'instant' });
    }
    initializeLazyGalleryImages();
    scheduleNearbyRowPreload();
  }

  /**
   * Displays the current thumbnail size in the toolbar.
   */
  function updateThumbSizeSlider() {
    const slider = document.getElementById('thumbnail-size');
    if (slider instanceof HTMLInputElement) {
      slider.value = String(currentThumbSize);
    }
  }

})();
