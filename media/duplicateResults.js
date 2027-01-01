/**
 * Webview script of the duplicate search panel: scan state, groups, navigation and deletion requests.
 */
(function() {
  'use strict';

  const vscodeApi = window.acquireVsCodeApi();
  const EMPTY_IMAGE_SRC = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
  /** Extensions that have their own color in badge.css. */
  const BADGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'tiff', 'tif', 'avif', 'heic', 'heif', 'ico'];
  let isRunning = false;
  /** Groups received from the extension, in the order of the rows. */
  let groups = [];
  let activeGroupIndex = -1;
  /** File of the active group displayed in the gallery. */
  let focusedFileIndex = 0;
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
   * Updates the toolbar for the scan state.
   * @param {string} status Result of the last scan.
   */
  function updateToolbar(status) {
    // The progress bar takes the place of the status during a scan.
    getElement('duplicate-search-status').hidden = isRunning;
    getElement('duplicate-search-status').textContent = status;
    getElement('duplicate-search-progress').hidden = !isRunning;
    getElement('duplicate-search-run-icon').textContent = isRunning ? '✕' : '⟳';
    getElement('duplicate-search-run-label').textContent = isRunning ? 'Cancel' : 'Scan';

    const runButton = getElement('duplicate-search-run-button');
    runButton.title = isRunning ? 'Cancel the search' : 'Search duplicates';
    runButton.setAttribute('aria-label', runButton.title);

    const copyCount = groups.reduce((count, group) => count + group.filePaths.length - 1, 0);
    getElement('duplicate-copy-count').textContent = String(copyCount);
    getElement('duplicate-delete-all-button').disabled = copyCount === 0;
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
    const fileCount = groups[activeGroupIndex]?.filePaths.length ?? 0;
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
        return createEmptyState('No duplicates found', 'This folder has no identical images.');
    }
  }

  /**
   * Shows which file of a group is kept.
   * @param {HTMLElement} row Group row.
   * @param {object} group Duplicate group.
   */
  function updateKeptFile(row, group) {
    row.querySelectorAll('.duplicate-file').forEach((button, index) => {
      const isKept = group.filePaths[index] === group.keptPath;
      button.classList.toggle('is-kept', isKept);
      button.setAttribute('aria-pressed', String(isKept));
      button.title = isKept ? `${group.fileNames[index]}: kept` : `Keep ${group.fileNames[index]} instead`;
    });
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

    const preview = document.createElement('img');
    preview.className = 'duplicate-group-thumb';
    preview.alt = '';
    preview.src = group.thumbnailSrc || EMPTY_IMAGE_SRC;
    preview.loading = 'lazy';
    preview.decoding = 'async';

    const files = document.createElement('div');
    files.className = 'duplicate-group-files';
    group.fileNames.forEach((name, fileIndex) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'duplicate-file';
      button.textContent = name;
      button.addEventListener('click', () => {
        group.keptPath = group.filePaths[fileIndex];
        updateKeptFile(row, group);
        vscodeApi.postMessage({ type: 'keep-duplicate', filePath: group.keptPath });
        // The gallery selection must no longer contain the kept file.
        activateGroup(groupIndex, fileIndex);
      });
      files.appendChild(button);
    });

    const extension = group.fileNames[0].split('.').pop().toLowerCase();
    const meta = document.createElement('div');
    meta.className = 'duplicate-group-meta';
    meta.appendChild(createBadge(`${String(group.filePaths.length)} files`));
    meta.appendChild(createBadge(extension.toUpperCase(), BADGE_EXTENSIONS.includes(extension) ? `badge-ext-${extension}` : ''));
    meta.appendChild(createBadge(formatFileSize(group.size)));
    if (group.width > 0 && group.height > 0) {
      meta.appendChild(createBadge(`${String(group.width)}×${String(group.height)}`));
    }

    const body = document.createElement('div');
    body.className = 'duplicate-group-body';
    body.append(files, meta);

    const copyCount = group.filePaths.length - 1;
    const deleteButton = getElement('duplicate-delete-template').content.firstElementChild.cloneNode(true);
    deleteButton.title = `Delete ${String(copyCount)} ${copyCount === 1 ? 'copy' : 'copies'}, keeping the checked file`;
    deleteButton.setAttribute('aria-label', deleteButton.title);
    deleteButton.querySelector('.gallery-delete-button-count').textContent = String(copyCount);
    deleteButton.addEventListener('click', () => {
      showClickHalo(deleteButton);
      vscodeApi.postMessage({ type: 'delete-duplicates', keptPath: group.keptPath });
    });

    row.append(preview, body, deleteButton);
    updateKeptFile(row, group);

    row.addEventListener('click', (event) => {
      if (event.target.closest('button')) {
        return;
      }
      // Clicking the active group again shows its next file.
      activateGroup(groupIndex, groupIndex === activeGroupIndex ? (focusedFileIndex + 1) % group.filePaths.length : 0);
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
   * Activates a group: the gallery selects its copies and shows one of its files.
   * @param {number} groupIndex Group position.
   * @param {number} fileIndex File to show in the gallery.
   */
  function activateGroup(groupIndex, fileIndex) {
    const group = groups[groupIndex];
    activeGroupIndex = groupIndex;
    resumeIndex = groupIndex;
    focusedFileIndex = fileIndex;
    highlightActiveRow();
    showClickHalo(getRows()[groupIndex]);
    updateFileNavigation();
    vscodeApi.postMessage({
      type: 'select-duplicate-group',
      keptPath: group.keptPath,
      focusedPath: group.filePaths[fileIndex]
    });
  }

  /**
   * Shows the previous or next file of the active group in the gallery.
   * @param {HTMLElement} button Clicked button.
   * @param {number} step -1 or 1.
   */
  function moveToFile(button, step) {
    const fileCount = groups[activeGroupIndex]?.filePaths.length ?? 0;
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
   * Displays new groups, keeping the active one and the keyboard focus.
   * @param {object[]} newGroups Groups received from the extension.
   */
  function replaceGroups(newGroups) {
    const list = getElement('duplicate-groups-list');
    const hasFocus = list.contains(document.activeElement);
    const activePaths = groups[activeGroupIndex]?.filePaths ?? [];
    const focusedPath = activePaths[focusedFileIndex];

    groups = newGroups;
    activeGroupIndex = groups.findIndex((group) => group.filePaths.some((filePath) => activePaths.includes(filePath)));
    focusedFileIndex = Math.max(0, groups[activeGroupIndex]?.filePaths.indexOf(focusedPath) ?? 0);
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
   * @param {object} state Phase, status, progress, error and groups.
   */
  function applyState(state) {
    isRunning = state.phase === 'running';
    // An unchanged list keeps its scroll position and focus.
    if (state.groups.length === 0 || JSON.stringify(state.groups) !== JSON.stringify(groups)) {
      replaceGroups(state.groups);
    }
    if (groups.length === 0) {
      getElement('duplicate-groups-list').replaceChildren(createPhaseMessage(state.phase, state.errorMessage));
    }
    updateProgress(state.progress);
    updateToolbar(state.status);
    updateFileNavigation();
  }

  window.addEventListener('DOMContentLoaded', () => {
    initializeThemeFromDom();

    const runButton = getElement('duplicate-search-run-button');
    runButton.addEventListener('click', () => {
      showClickHalo(runButton);
      vscodeApi.postMessage({ type: isRunning ? 'cancel-duplicate-search' : 'start-duplicate-search' });
    });

    const deleteAllButton = getElement('duplicate-delete-all-button');
    deleteAllButton.addEventListener('click', () => {
      showClickHalo(deleteAllButton);
      vscodeApi.postMessage({ type: 'delete-duplicates' });
    });

    const previousButton = getElement('duplicate-nav-prev-button');
    previousButton.addEventListener('click', () => moveToFile(previousButton, -1));
    const nextButton = getElement('duplicate-nav-next-button');
    nextButton.addEventListener('click', () => moveToFile(nextButton, 1));

    document.addEventListener('keydown', (event) => {
      const isArrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      if (isArrow && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && groups.length > 0) {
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
