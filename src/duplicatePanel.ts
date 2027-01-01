/**
 * Panel listing the identical files or similar images of a gallery.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { processWithConcurrencyLimit } from './concurrency';
import {
  type DuplicateGroup,
  findDeletableFiles,
  findIdenticalGroups,
  findSimilarGroups,
  isFullySelected,
  type KnownFileValue
} from './duplicateScan';
import type { GalleryImageMeta } from './galleryCache';
import { formatBytes } from './imageFiles';
import { getImageInspectorSettings, type ImageInspectorSettings } from './settings';
import type { ImageSignature } from './similarImages';
import { buildDuplicateResultsWebview } from './webview';

const REFRESH_DELAY_MS = 100;
const PROGRESS_INTERVAL_MS = 100;

/** Access to the gallery the panel belongs to. */
export interface DuplicatePanelGallery {
  readonly folderPath: string;
  /** @returns Images currently in the gallery. */
  getImages(): readonly GalleryImageMeta[];
  /** Sends a message to the gallery webview. */
  postMessage(message: Record<string, unknown>): void;
  /** Opens two images side by side. */
  openComparison(leftPath: string, rightPath: string): void;
  /** Removes images from the gallery and moves their files to the trash. */
  deleteImages(images: readonly GalleryImageMeta[]): Promise<unknown>;
}

/**
 * Searches the duplicates of one gallery and displays them next to it.
 *
 * Once a scan is complete, its results follow the changes of the gallery.
 */
export class DuplicatePanel {
  private panel: vscode.WebviewPanel | undefined;
  private mode: 'identical' | 'similar' = 'identical';
  private phase: 'idle' | 'running' | 'complete' | 'cancelled' | 'failed' = 'idle';
  private progress = { completed: 0, total: 0 };
  private errorMessage = '';
  private groups: DuplicateGroup[] = [];
  /** Kept between scans, so only new and modified files are read again. */
  private readonly knownHashes = new Map<string, KnownFileValue<string>>();
  private readonly knownSignatures = new Map<string, KnownFileValue<ImageSignature>>();
  /** Whether the gallery changed since the last scan started. */
  private isOutdated = false;
  /** Incremented to cancel the current scan. */
  private scanGeneration = 0;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * @param gallery Gallery to search.
   * @param extensionUri Extension root URI.
   */
  constructor(
    private readonly gallery: DuplicatePanelGallery,
    private readonly extensionUri: vscode.Uri
  ) {}

  /**
   * Opens the panel beside the gallery, or reveals it.
   */
  open(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
      return;
    }

    const { folderPath } = this.gallery;
    const panel = vscode.window.createWebviewPanel(
      'imageInspector.duplicateResults',
      `Duplicates: ${path.basename(folderPath)}`,
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media'), vscode.Uri.file(folderPath)]
      }
    );
    this.panel = panel;
    panel.webview.onDidReceiveMessage((message: unknown) => this.handleMessage(message));
    panel.onDidDispose(() => this.handleClosed());
    panel.webview.html = buildDuplicateResultsWebview(panel.webview, folderPath, this.extensionUri, {
      themeAccentRgb: getImageInspectorSettings().themeAccentRgb
    });
  }

  /**
   * Closes the panel and stops its work.
   */
  dispose(): void {
    this.panel?.dispose();
  }

  /**
   * Applies the extension settings to the panel.
   *
   * @param settings Current extension settings.
   */
  updateSettings(settings: ImageInspectorSettings): void {
    void this.panel?.webview.postMessage({
      type: 'update-settings',
      settings: { themeAccentRgb: settings.themeAccentRgb }
    });
  }

  /**
   * Updates the results after images were added to or removed from the gallery.
   */
  handleImagesChanged(): void {
    this.isOutdated = true;
    this.scheduleRefresh();
  }

  /**
   * Updates the results after an image was loaded or modified, when it can affect them.
   *
   * @param previous Previous image metadata.
   * @param current New image metadata.
   */
  handleImageUpdated(previous: GalleryImageMeta, current: GalleryImageMeta): void {
    // Images still loading have no size: their file has not changed.
    const isModified = previous.size > 0 && (previous.size !== current.size || previous.mtimeMs !== current.mtimeMs);
    if (
      isModified
      || this.phase === 'running'
      || (this.mode === 'similar' && previous.thumbUrl !== current.thumbUrl)
      || this.groups.some((group) => group.files.some((file) => file.path === current.filePath))
    ) {
      this.handleImagesChanged();
    }
  }

  /**
   * Handles one message of the webview.
   *
   * @param rawMessage Received message.
   */
  private handleMessage(rawMessage: unknown): void {
    if (!rawMessage || typeof rawMessage !== 'object' || !('type' in rawMessage)) {
      return;
    }

    const message = rawMessage as {
      type: string;
      mode?: unknown;
      filePaths?: unknown;
      focusedPath?: unknown;
    };
    switch (message.type) {
      case 'duplicate-panel-ready':
        if (this.phase === 'complete' && !this.isOutdated) {
          this.postState();
        } else {
          void this.scan();
        }
        break;
      case 'set-duplicate-mode':
        this.mode = message.mode === 'similar' ? 'similar' : 'identical';
        void this.scan();
        break;
      case 'start-duplicate-search':
        void this.scan();
        break;
      case 'cancel-duplicate-search':
        if (this.phase === 'running') {
          this.scanGeneration += 1;
          this.phase = 'cancelled';
          this.postState();
        }
        break;
      case 'select-duplicate-files':
        this.gallery.postMessage({
          type: 'select-duplicate-files',
          filePaths: this.filterGroupedPaths(message.filePaths),
          focusedPath: message.focusedPath
        });
        break;
      case 'compare-duplicates': {
        const filePaths = this.filterGroupedPaths(message.filePaths);
        if (filePaths.length === 2) {
          this.gallery.openComparison(filePaths[0], filePaths[1]);
        }
        break;
      }
      case 'delete-duplicates':
        void this.deleteFiles(new Set(this.filterGroupedPaths(message.filePaths)));
        break;
    }
  }

  /**
   * Keeps the paths that belong to the current groups.
   *
   * @param filePaths Paths received from the webview.
   * @returns Known paths, in the same order.
   */
  private filterGroupedPaths(filePaths: unknown): string[] {
    const groupedPaths = new Set(this.groups.flatMap((group) => group.files.map((file) => file.path)));
    return Array.isArray(filePaths)
      ? filePaths.filter((filePath): filePath is string => groupedPaths.has(filePath))
      : [];
  }

  /**
   * Stops the work that only serves the closed panel.
   */
  private handleClosed(): void {
    this.panel = undefined;
    clearTimeout(this.refreshTimer);
    this.scanGeneration += 1;
    // An interrupted scan or refresh starts again when the panel is opened.
    this.isOutdated = true;
    if (this.phase === 'running') {
      this.phase = 'cancelled';
    }
  }

  /**
   * Sends the scan state and its results to the webview.
   */
  private postState(): void {
    void this.panel?.webview.postMessage({
      type: 'duplicate-panel-state',
      mode: this.mode,
      phase: this.phase,
      status: this.getStatus(),
      progress: this.progress,
      errorMessage: this.errorMessage,
      groups: this.groups
    });
  }

  /**
   * Describes the scan state.
   *
   * @returns Short text displayed in the toolbar.
   */
  private getStatus(): string {
    if (this.phase === 'cancelled') {
      return 'Scan cancelled';
    }
    if (this.phase === 'failed') {
      return 'Scan failed';
    }
    if (this.groups.length === 0) {
      return this.mode === 'similar' ? 'No similar images found' : 'No duplicates found';
    }

    const fileCount = this.groups.reduce((count, group) => count + group.files.length, 0);
    return `${formatCount(this.groups.length, 'group')}, ${formatCount(fileCount, 'file')}`;
  }

  /**
   * Updates the results shortly after the last change of the gallery.
   */
  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    if (!this.panel || this.phase !== 'complete') {
      return;
    }

    this.refreshTimer = setTimeout(() => {
      if (this.panel && this.phase === 'complete') {
        void this.scan(true);
      }
    }, REFRESH_DELAY_MS);
  }

  /**
   * Searches the duplicates, replacing any scan in progress.
   *
   * @param isRefresh Whether the current results stay displayed until the new ones are ready.
   */
  private async scan(isRefresh = false): Promise<void> {
    this.scanGeneration += 1;
    const generation = this.scanGeneration;
    const isCancelled = (): boolean => generation !== this.scanGeneration;
    this.isOutdated = false;
    if (!isRefresh) {
      this.phase = 'running';
      this.groups = [];
      this.progress = { completed: 0, total: 0 };
      this.postState();
    }

    let lastProgressAt = 0;
    const onProgress = (completed: number, total: number): void => {
      const now = Date.now();
      if (isRefresh || isCancelled() || now - lastProgressAt < PROGRESS_INTERVAL_MS) {
        return;
      }

      lastProgressAt = now;
      this.progress = { completed, total };
      void this.panel?.webview.postMessage({ type: 'duplicate-scan-progress', progress: this.progress });
    };

    try {
      const images = [...this.gallery.getImages()];
      const groups = this.mode === 'similar'
        ? await findSimilarGroups(images, this.knownSignatures, isCancelled, onProgress)
        : await findIdenticalGroups(images, this.knownHashes, isCancelled, onProgress);
      if (isCancelled()) {
        return;
      }

      this.groups = groups;
      this.phase = 'complete';
    } catch (error) {
      if (isCancelled()) {
        return;
      }

      this.groups = [];
      this.phase = 'failed';
      this.errorMessage = error instanceof Error ? error.message : 'Unable to scan for duplicates.';
    }

    this.postState();
    if (this.isOutdated) {
      this.scheduleRefresh();
    }
  }

  /**
   * Moves the selected files to the trash after a confirmation.
   *
   * @param selectedPaths Files of the current groups.
   */
  private async deleteFiles(selectedPaths: ReadonlySet<string>): Promise<void> {
    if (selectedPaths.size === 0) {
      return;
    }

    const groups = this.groups.filter((group) => group.files.some((file) => selectedPaths.has(file.path)));
    const selectedFiles = groups.flatMap((group) => group.files).filter((file) => selectedPaths.has(file.path));
    const bytes = selectedFiles.reduce((total, file) => total + file.size, 0);
    const fullGroupCount = groups.filter((group) => isFullySelected(group, selectedPaths)).length;
    const details = [
      fullGroupCount > 0
        ? `Warning: all the files of ${formatCount(fullGroupCount, 'group')} are selected, so no copy will remain.`
        : 'At least one file remains in each group.',
      this.mode === 'similar' ? 'These images look the same but are not always identical.' : '',
      `Recoverable space: ${formatBytes(bytes)}.`
    ];
    const deleteLabel = 'Move to Trash';
    const choice = await vscode.window.showWarningMessage(
      `Move ${formatCount(selectedFiles.length, 'file')} to the trash?`,
      { modal: true, detail: details.filter(Boolean).join(' ') },
      deleteLabel
    );
    if (choice !== deleteLabel) {
      return;
    }

    const deletablePaths = new Set<string>();
    await processWithConcurrencyLimit(groups, 8, async (group) => {
      for (const filePath of await findDeletableFiles(group, selectedPaths)) {
        deletablePaths.add(filePath);
      }
    });
    if (deletablePaths.size < selectedFiles.length) {
      void vscode.window.showWarningMessage(
        `${formatCount(selectedFiles.length - deletablePaths.size, 'file')} not deleted: files changed since the scan.`
      );
    }

    await this.gallery.deleteImages(this.gallery.getImages().filter((image) => deletablePaths.has(image.filePath)));
  }
}

/**
 * Formats a number of items.
 *
 * @param count Number of items.
 * @param noun Singular name of the items.
 * @returns Text such as "1 file" or "3 files".
 */
function formatCount(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`;
}
