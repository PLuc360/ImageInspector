/**
 * Webview script of the duplicate search panel: scan state, groups, selection, navigation and deletion requests.
 */
(function() {
  'use strict';

  const vscodeApi = window.acquireVsCodeApi();
  const EMPTY_IMAGE_SRC = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
  /** Extensions that have their own color in badge.css. */
  const BADGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'tiff', 'tif', 'avif', 'heic', 'heif', 'ico'];
  /** Ways to choose one file in each group: the one with the lowest value, or the highest one. */
  const SELECTION_CRITERIA = [
    { name: 'smallest file', getValue: (file) => file.size, isLowest: true, isSimilarOnly: true },
    { name: 'largest file', getValue: (file) => file.size, isLowest: false, isSimilarOnly: true },
    { name: 'smallest dimensions', getValue: getPixelCount, isLowest: true, isSimilarOnly: true },
    { name: 'largest dimensions', getValue: getPixelCount, isLowest: false, isSimilarOnly: true },
    { name: 'oldest', getValue: (file) => file.mtimeMs, isLowest: true },
    { name: 'newest', getValue: (file) => file.mtimeMs, isLowest: false },
    { name: 'shortest name', getValue: (file) => file.name.length, isLowest: true },
    { name: 'longest name', getValue: (file) => file.name.length, isLowest: false }
  ];
  let isRunning = false;
  /** 'identical' or 'similar'. */
  let mode = 'identical';
  /** Groups received from the extension, in the order of the rows. */
  let groups = [];
  /** Files to delete. Nothing is selected until the user asks for it. */
  let selectedPaths = new Set();
  /** Result of the last scan, displayed in the toolbar. */
  let scanStatus = '';
  let activeGroupIndex = -1;
  /** File of the active group displayed in the gallery. */
  let focusedFileIndex = 0;
  /** File shown by the last comparison, until another file is displayed. */
  let comparedPath = '';
  /** Where the keyboard starts when no group is active, such as after deleting the active one. */
  let resumeIndex = 0;

  /**
   * Applies the accent color used by duplicate panel visual effects.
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
   * Replays the click animation of the gallery on an element.
   * @param {HTMLElement} element Clicked element.
   */
  function showClickHalo(element) {
    element.classList.remove('click-halo');
    void element.offsetWidth;
    element.classList.add('click-halo');
  }

  /**
   * Formats a file size like the gallery.
   * @param {number} size Size in bytes.
   * @returns {string} Readable size.
   */
  function formatFileSize(size) {
    if (size < 1024) return `${size} bytes`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(2)} MB`;
    return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  /**
   * Creates one information badge.
   * @param {string} text Badge text.
   * @param {string} [className] Additional class.
   * @returns {HTMLElement} Badge element.
   */
  function createBadge(text, className = '') {
    const badge = document.createElement('span');
    badge.className = `badge ${className}`.trim();
    badge.textContent = text;
    return badge;
  }

  /**
   * Returns an element of the page.
   * @param {string} id Element id.
   * @returns {HTMLElement} Element.
   */
  function getElement(id) {
    return document.getElementById(id);
  }

  /**
   * Lists the displayed group rows.
   * @returns {HTMLElement[]} Rows, in the order of the groups.
   */
  function getRows() {
    return [...document.querySelectorAll('.duplicate-group-item')];
  }

  /**
   * Updates the toolbar for the scan state and the selection.
   */
  function updateToolbar() {
    // The progress bar takes the place of the status during a scan.
    getElement('duplicate-search-status').hidden = isRunning;
    const selectedFiles = groups.flatMap((group) => group.files).filter((file) => selectedPaths.has(file.path));
    const selectedSize = selectedFiles.reduce((total, file) => total + file.size, 0);
    getElement('duplicate-search-status').textContent = selectedFiles.length > 0
      ? `${scanStatus}, ${String(selectedFiles.length)} selected (${formatFileSize(selectedSize)})`
      : scanStatus;
    getElement('duplicate-search-progress').hidden = !isRunning;
    getElement('duplicate-search-run-icon').textContent = isRunning ? '✕' : '⟳';
    getElement('duplicate-search-run-label').textContent = isRunning ? 'Cancel' : 'Scan';

    const runButton = getElement('duplicate-search-run-button');
    runButton.title = isRunning ? 'Cancel the search' : 'Search duplicates';
    runButton.setAttribute('aria-label', runButton.title);

    getElement('duplicate-selection-count').textContent = String(selectedFiles.length);
    getElement('duplicate-delete-all-button').disabled = selectedFiles.length === 0;
    getElement('duplicate-selection-filter').disabled = groups.length === 0;
    getElement('duplicate-name-filter').disabled = groups.length === 0;
    getElement('duplicate-mode').value = mode;
  }

  /**
   * Updates the progress bar.
   * @param {{ completed: number; total: number }} progress Number of compared files.
   */
  function updateProgress({ completed, total }) {
    const percent = String(total > 0 ? Math.round((completed / total) * 100) : 0);
    getElement('duplicate-search-progress-label').textContent = `Comparing files... ${percent}%`;
    getElement('duplicate-search-progress-track').setAttribute('aria-valuenow', percent);
    getElement('duplicate-search-progress-bar').style.width = `${percent}%`;
  }

  /**
   * Updates the buttons moving between the files of the active group.
   */
  function updateFileNavigation() {
    const fileCount = groups[activeGroupIndex]?.files.length ?? 0;
    getElement('duplicate-nav-prev-button').disabled = fileCount === 0;
    getElement('duplicate-nav-next-button').disabled = fileCount === 0;
    getElement('duplicate-nav-position').textContent = fileCount === 0
      ? '-- / --'
      : `${String(focusedFileIndex + 1)} / ${String(fileCount)}`;
  }

  /**
   * Creates the centered empty state of the gallery.
   * @param {string} title Main message.
   * @param {string} subtitle Additional explanation.
   * @returns {HTMLElement} Empty state.
   */
  function createEmptyState(title, subtitle) {
    const placeholder = document.createElement('div');
    placeholder.className = 'gallery-empty';
    placeholder.innerHTML = '<div class="gallery-empty-icon" aria-hidden="true">'
      + '<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">'
      + '<rect x="3" y="7" width="12" height="12" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-4"/></svg></div>'
      + '<p class="gallery-empty-title"></p><p class="gallery-empty-subtitle"></p>';
    placeholder.querySelector('.gallery-empty-title').textContent = title;
    placeholder.querySelector('.gallery-empty-subtitle').textContent = subtitle;
    return placeholder;
  }

  /**
   * Explains why no group is displayed.
   * @param {string} phase Scan phase.
   * @param {string} errorMessage Error of a failed scan.
   * @returns {HTMLElement} Empty state.
   */
  function createPhaseMessage(phase, errorMessage) {
    switch (phase) {
      case 'running':
        return createEmptyState('Searching for duplicates', 'Comparing the files of this folder.');
      case 'cancelled':
        return createEmptyState('Scan cancelled', 'Press Scan to continue it.');
      case 'failed':
        return createEmptyState('Scan failed', errorMessage);
      default:
        return mode === 'similar'
          ? createEmptyState('No similar images found', 'This folder has no resized, recompressed, converted or framed copies.')
          : createEmptyState('No duplicates found', 'This folder has no identical images.');
    }
  }

  /**
   * Returns the number of pixels of an image.
   * @param {object} file File of a group.
   * @returns {number} Pixel count.
   */
  function getPixelCount(file) {
    return file.width * file.height;
  }

  /**
   * Compares two files of a group: the best one has the most pixels, then the most bytes. Between identical
   * files, it is the oldest one, then the one with the shortest name, because copies often get a longer name.
   * @param {object} left First file.
   * @param {object} right Second file.
   * @returns {number} Negative number when the first file is better.
   */
  function compareQuality(left, right) {
    return getPixelCount(right) - getPixelCount(left)
      || right.size - left.size
      || left.mtimeMs - right.mtimeMs
      || left.name.length - right.name.length;
  }

  /**
   * Finds the best file of a group.
   * @param {object[]} files Files of the group.
   * @returns {object} Best file.
   */
  function findBestFile(files) {
    return [...files].sort(compareQuality)[0];
  }

  /**
   * Selects one file of a group, or all the others.
   * @param {object[]} files Files of the group.
   * @param {object} criterion Item of SELECTION_CRITERIA.
   * @param {boolean} isExcept Whether the found file is the only one left unselected.
   * @returns {object[]} Files to select.
   */
  function selectByCriterion(files, { getValue, isLowest }, isExcept) {
    // Between equal files, the best one is the one that stays unselected.
    const [found] = [...files].sort((left, right) => (
      (getValue(left) - getValue(right)) * (isLowest ? 1 : -1) || compareQuality(left, right) * (isExcept ? 1 : -1)
    ));
    return isExcept ? files.filter((file) => file !== found) : [found];
  }

  /**
   * Selects the files of a group by name, leaving the best one when they all match.
   * @param {object[]} files Files of the group.
   * @param {string} text Searched text, ignoring case.
   * @returns {object[]} Files to select.
   */
  function selectByName(files, text) {
    const query = text.trim().toLowerCase();
    const matches = query ? files.filter((file) => file.name.toLowerCase().includes(query)) : [];
    return matches.length === files.length ? matches.filter((file) => file !== findBestFile(files)) : matches;
  }

  /**
   * Replaces the selection with the files chosen in each group.
   * @param {(files: object[]) => object[]} selectFiles Returns the files to select in a group.
   */
  function applyFilter(selectFiles) {
    setSelection(new Set(groups.flatMap((group) => selectFiles(group.files).map((file) => file.path))));
    if (activeGroupIndex !== -1) {
      vscodeApi.postMessage({ type: 'select-duplicate-files', filePaths: getSelectedPaths(groups[activeGroupIndex]) });
    }
  }

  /**
   * Fills the list of selection filters for the current mode.
   */
  function updateSelectionFilter() {
    // Identical files all have the same size and dimensions.
    const createOptions = (action, prefix) => SELECTION_CRITERIA.flatMap(({ name, isSimilarOnly }, index) => (
      isSimilarOnly && mode !== 'similar' ? [] : [new Option(`${prefix} ${name}`, `${action}:${String(index)}`)]
    ));
    const createGroup = (label, options) => {
      const group = document.createElement('optgroup');
      group.label = label;
      group.append(...options);
      return group;
    };
    const placeholder = new Option('Select...', '');
    placeholder.hidden = true;
    getElement('duplicate-selection-filter').replaceChildren(
      placeholder,
      new Option('Nothing', 'none'),
      createGroup('One file per group', createOptions('only', 'The')),
      createGroup('All files except one per group', createOptions('except', 'All except the'))
    );
  }

  /**
   * Lists the selected files of a group.
   * @param {object} group Duplicate group.
   * @returns {string[]} File paths.
   */
  function getSelectedPaths(group) {
    return group.files.map((file) => file.path).filter((filePath) => selectedPaths.has(filePath));
  }

  /**
   * Replaces the selection and displays it.
   * @param {Set<string>} paths Selected file paths.
   */
  function setSelection(paths) {
    selectedPaths = paths;
    getRows().forEach((row, index) => updateRowSelection(row, groups[index]));
    updateToolbar();
  }

  /**
   * Shows which files of a group are selected.
   * @param {HTMLElement} row Group row.
   * @param {object} group Duplicate group.
   */
  function updateRowSelection(row, group) {
    row.querySelectorAll('.duplicate-file').forEach((button, index) => {
      const { path } = group.files[index];
      const isSelected = selectedPaths.has(path);
      button.classList.toggle('is-selected', isSelected);
      button.setAttribute('aria-pressed', String(isSelected));
      button.title = `${isSelected ? 'Deselect' : 'Select'} ${getFileLabel(group.files[index])}`;
    });

    const count = getSelectedPaths(group).length;
    const isFullySelected = count === group.files.length;
    row.classList.toggle('is-fully-selected', isFullySelected);
    const deleteButton = row.querySelector('.duplicate-group-delete');
    deleteButton.disabled = count === 0;
    deleteButton.title = isFullySelected ? 'Delete every file of this group: no copy will remain' : 'Delete the selected files of this group';
    deleteButton.setAttribute('aria-label', deleteButton.title);
    deleteButton.querySelector('.gallery-delete-button-count').textContent = String(count);
  }

  /**
   * Returns the name of a file, after its subfolder if any.
   * @param {object} file File of a group.
   * @returns {string} Name, such as "icons/a.png".
   */
  function getFileLabel(file) {
    return file.folder ? `${file.folder}/${file.name}` : file.name;
  }

  /**
   * Creates the thumbnail of a file.
   * @param {object} file File of a group.
   * @returns {HTMLElement} Image.
   */
  function createThumbnail(file) {
    const preview = document.createElement('img');
    preview.className = 'duplicate-group-thumb';
    preview.alt = '';
    preview.src = file.thumbnailSrc || EMPTY_IMAGE_SRC;
    preview.loading = 'lazy';
    preview.decoding = 'async';
    return preview;
  }

  /**
   * Creates the badge showing the type of a file.
   * @param {object} file File of a group.
   * @returns {HTMLElement} Badge element.
   */
  function createTypeBadge(file) {
    const extension = file.name.split('.').pop().toLowerCase();
    return createBadge(extension.toUpperCase(), BADGE_EXTENSIONS.includes(extension) ? `badge-ext-${extension}` : '');
  }

  /**
   * Creates the badges that help choosing a file: type, size and dimensions.
   * @param {object} file File of a group.
   * @returns {HTMLElement[]} Badges.
   */
  function createFileBadges(file) {
    const badges = [createTypeBadge(file), createBadge(formatFileSize(file.size))];
    if (file.width > 0 && file.height > 0) {
      badges.push(createBadge(`${String(file.width)}×${String(file.height)}`));
    }
    return badges;
  }

  /**
   * Creates an element containing badges.
   * @param {HTMLElement[]} badges Badges to display.
   * @returns {HTMLElement} Container.
   */
  function createMeta(badges) {
    const meta = document.createElement('span');
    meta.className = 'duplicate-group-meta';
    meta.append(...badges);
    return meta;
  }

  /**
   * Creates the row of one duplicate group.
   * @param {object} group Duplicate group.
   * @param {number} groupIndex Group position.
   * @returns {HTMLElement} Row.
   */
  function createGroupRow(group, groupIndex) {
    const row = document.createElement('article');
    row.className = 'duplicate-group-item';
    row.setAttribute('role', 'listitem');
    row.tabIndex = 0;

    // Similar images differ: each one shows its own thumbnail and details.
    const isSimilar = mode === 'similar';
    row.classList.toggle('is-similar', isSimilar);

    const files = document.createElement('div');
    files.className = 'duplicate-group-files';
    group.files.forEach((file, fileIndex) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'duplicate-file';
      const label = document.createElement('span');
      label.className = 'duplicate-file-name';
      label.textContent = getFileLabel(file);
      if (isSimilar) {
        button.append(createThumbnail(file), label, createMeta(createFileBadges(file)));
      } else {
        button.append(label);
      }
      button.addEventListener('click', () => {
        const paths = new Set(selectedPaths);
        if (!paths.delete(file.path)) {
          paths.add(file.path);
        }
        setSelection(paths);
        getElement('duplicate-name-filter').value = '';
        activateGroup(groupIndex, fileIndex);
      });
      files.appendChild(button);
    });

    const body = document.createElement('div');
    body.className = 'duplicate-group-body';
    body.append(files);
    if (!isSimilar) {
      body.append(createMeta([createBadge(`${String(group.files.length)} files`), ...createFileBadges(group.files[0])]));
      row.append(createThumbnail(group.files[0]));
    }

    const actions = getElement('duplicate-actions-template').content.firstElementChild.cloneNode(true);
    const compareButton = actions.querySelector('.duplicate-group-compare');
    if (isSimilar) {
      compareButton.title = group.files.length === 2
        ? 'Compare the two images side by side'
        : 'Compare the largest image with each other one in turn, side by side';
      compareButton.setAttribute('aria-label', compareButton.title);
      compareButton.addEventListener('click', () => {
        showClickHalo(compareButton);
        compareNextFile(groupIndex);
      });
    } else {
      // Identical files have nothing to compare.
      compareButton.remove();
    }

    const deleteButton = actions.querySelector('.duplicate-group-delete');
    deleteButton.addEventListener('click', () => {
      showClickHalo(deleteButton);
      vscodeApi.postMessage({ type: 'delete-duplicates', filePaths: getSelectedPaths(group) });
    });

    row.append(body, actions);
    updateRowSelection(row, group);

    row.addEventListener('click', (event) => {
      if (event.target.closest('button')) {
        return;
      }
      // Clicking the active group again shows its next file.
      activateGroup(groupIndex, groupIndex === activeGroupIndex ? (focusedFileIndex + 1) % group.files.length : 0);
    });
    row.addEventListener('keydown', (event) => {
      if (event.target === row && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        row.click();
      }
    });
    return row;
  }

  /**
   * Highlights the row of the active group.
   */
  function highlightActiveRow() {
    getRows().forEach((row, index) => {
      row.classList.toggle('is-active', index === activeGroupIndex);
      if (index === activeGroupIndex) {
        row.setAttribute('aria-current', 'true');
      } else {
        row.removeAttribute('aria-current');
      }
    });
  }

  /**
   * Activates a group: the gallery applies its selection and shows one of its files.
   * @param {number} groupIndex Group position.
   * @param {number} fileIndex File to show in the gallery.
   */
  function activateGroup(groupIndex, fileIndex) {
    const group = groups[groupIndex];
    activeGroupIndex = groupIndex;
    resumeIndex = groupIndex;
    focusedFileIndex = fileIndex;
    comparedPath = '';
    highlightActiveRow();
    showClickHalo(getRows()[groupIndex]);
    updateFileNavigation();
    vscodeApi.postMessage({
      type: 'select-duplicate-files',
      filePaths: getSelectedPaths(group),
      focusedPath: group.files[fileIndex].path
    });
  }

  /**
   * Opens the best image of a group beside another one: the focused one, then the next one at each call.
   * @param {number} groupIndex Group position.
   */
  function compareNextFile(groupIndex) {
    const { files } = groups[groupIndex];
    const bestFile = findBestFile(files);
    let fileIndex = groupIndex === activeGroupIndex ? focusedFileIndex : 0;
    if (files[fileIndex].path === comparedPath) {
      fileIndex = (fileIndex + 1) % files.length;
    }
    if (files[fileIndex] === bestFile) {
      fileIndex = (fileIndex + 1) % files.length;
    }

    activateGroup(groupIndex, fileIndex);
    comparedPath = files[fileIndex].path;
    vscodeApi.postMessage({ type: 'compare-duplicates', filePaths: [bestFile.path, comparedPath] });
  }

  /**
   * Shows the previous or next file of the active group in the gallery.
   * @param {HTMLElement} button Clicked button.
   * @param {number} step -1 or 1.
   */
  function moveToFile(button, step) {
    const fileCount = groups[activeGroupIndex]?.files.length ?? 0;
    if (fileCount > 0) {
      activateGroup(activeGroupIndex, (focusedFileIndex + step + fileCount) % fileCount);
      showClickHalo(button);
    }
  }

  /**
   * Activates the previous or next group.
   * @param {number} step -1 or 1.
   */
  function moveToGroup(step) {
    let index = activeGroupIndex + step;
    if (activeGroupIndex === -1) {
      index = step > 0 ? resumeIndex : resumeIndex - 1;
    }
    index = Math.min(Math.max(index, 0), groups.length - 1);
    if (index !== activeGroupIndex) {
      activateGroup(index, 0);
    }
    const row = getRows()[index];
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  }

  /**
   * Displays new groups, keeping the selection, the active group and the keyboard focus.
   * @param {object[]} newGroups Groups received from the extension.
   */
  function replaceGroups(newGroups) {
    const list = getElement('duplicate-groups-list');
    const hasFocus = list.contains(document.activeElement);
    const activePaths = (groups[activeGroupIndex]?.files ?? []).map((file) => file.path);
    const focusedPath = activePaths[focusedFileIndex];

    groups = newGroups;
    selectedPaths = new Set(groups.flatMap(getSelectedPaths));
    activeGroupIndex = groups.findIndex((group) => group.files.some((file) => activePaths.includes(file.path)));
    focusedFileIndex = Math.max(0, groups[activeGroupIndex]?.files.findIndex((file) => file.path === focusedPath) ?? 0);
    resumeIndex = activeGroupIndex === -1 ? Math.min(resumeIndex, Math.max(0, groups.length - 1)) : activeGroupIndex;

    const rows = groups.map(createGroupRow);
    list.replaceChildren(...rows);
    highlightActiveRow();
    if (hasFocus) {
      rows[resumeIndex]?.focus({ preventScroll: true });
    }
  }

  /**
   * Displays the scan state received from the extension.
   * @param {object} state Mode, phase, status, progress, error and groups.
   */
  function applyState(state) {
    const isModeChanged = state.mode !== mode;
    isRunning = state.phase === 'running';
    mode = state.mode;
    if (isModeChanged) {
      updateSelectionFilter();
    }
    // An unchanged list keeps its scroll position and focus.
    if (isModeChanged || state.groups.length === 0 || JSON.stringify(state.groups) !== JSON.stringify(groups)) {
      replaceGroups(state.groups);
    }
    if (groups.length === 0) {
      getElement('duplicate-name-filter').value = '';
      getElement('duplicate-groups-list').replaceChildren(createPhaseMessage(state.phase, state.errorMessage));
    }
    updateProgress(state.progress);
    scanStatus = state.status;
    updateToolbar();
    updateFileNavigation();
  }

  window.addEventListener('DOMContentLoaded', () => {
    initializeThemeFromDom();

    const runButton = getElement('duplicate-search-run-button');
    runButton.addEventListener('click', () => {
      showClickHalo(runButton);
      vscodeApi.postMessage({ type: isRunning ? 'cancel-duplicate-search' : 'start-duplicate-search' });
    });

    const modeSelect = getElement('duplicate-mode');
    modeSelect.addEventListener('change', () => {
      showClickHalo(modeSelect);
      vscodeApi.postMessage({ type: 'set-duplicate-mode', mode: modeSelect.value });
    });

    const deleteAllButton = getElement('duplicate-delete-all-button');
    deleteAllButton.addEventListener('click', () => {
      showClickHalo(deleteAllButton);
      vscodeApi.postMessage({ type: 'delete-duplicates', filePaths: [...selectedPaths] });
    });

    const selectionFilter = getElement('duplicate-selection-filter');
    updateSelectionFilter();
    selectionFilter.addEventListener('change', () => {
      showClickHalo(selectionFilter);
      const [action, criterionIndex] = selectionFilter.value.split(':');
      // The list only triggers actions: the selection can then be changed file by file.
      selectionFilter.value = '';
      applyFilter((files) => (action === 'none'
        ? []
        : selectByCriterion(files, SELECTION_CRITERIA[Number(criterionIndex)], action === 'except')));
      getElement('duplicate-name-filter').value = '';
    });
    const nameFilter = getElement('duplicate-name-filter');
    nameFilter.addEventListener('input', () => applyFilter((files) => selectByName(files, nameFilter.value)));

    const previousButton = getElement('duplicate-nav-prev-button');
    previousButton.addEventListener('click', () => moveToFile(previousButton, -1));
    const nextButton = getElement('duplicate-nav-next-button');
    nextButton.addEventListener('click', () => moveToFile(nextButton, 1));

    document.addEventListener('keydown', (event) => {
      const isArrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      if (isArrow && !event.target.closest('select, input') && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && groups.length > 0) {
        event.preventDefault();
        moveToGroup(event.key === 'ArrowDown' ? 1 : -1);
      }
    });

    updateFileNavigation();
    vscodeApi.postMessage({ type: 'duplicate-panel-ready' });
  });

  window.addEventListener('message', ({ data: message }) => {
    if (message?.type === 'update-settings') {
      applyThemeAccentRgb(message.settings?.themeAccentRgb);
    } else if (message?.type === 'duplicate-panel-state') {
      applyState(message);
    } else if (message?.type === 'duplicate-scan-progress') {
      updateProgress(message.progress);
    }
  });
})();
