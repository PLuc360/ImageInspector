/**
 * Panel listing the identical files of a gallery.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { processWithConcurrencyLimit } from './concurrency';
import { type DuplicateGroup, findDeletableCopies, findDuplicateGroups, type KnownFileHash } from './duplicateScan';
import type { GalleryImageMeta } from './galleryCache';
import { formatBytes } from './imageFiles';
import { getImageInspectorSettings, type ImageInspectorSettings } from './settings';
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
  private phase: 'idle' | 'running' | 'complete' | 'cancelled' | 'failed' = 'idle';
  private progress = { completed: 0, total: 0 };
  private errorMessage = '';
  private groups: DuplicateGroup[] = [];
  /** Kept between scans, so only new and modified files are read again. */
  private readonly knownHashes = new Map<string, KnownFileHash>();
  /** Files the user chose to keep. */
  private readonly chosenPaths = new Set<string>();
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
      || this.groups.some((group) => group.filePaths.includes(current.filePath))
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

    const message = rawMessage as { type: string; filePath?: unknown; keptPath?: unknown; focusedPath?: unknown };
    switch (message.type) {
      case 'duplicate-panel-ready':
        if (this.phase === 'complete' && !this.isOutdated) {
          this.postState();
        } else {
          void this.scan();
        }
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
      case 'keep-duplicate':
        this.keepFile(message.filePath);
        break;
      case 'select-duplicate-group': {
        const group = this.groups.find(({ keptPath }) => keptPath === message.keptPath);
        if (group) {
          this.gallery.postMessage({
            type: 'select-duplicate-group',
            filePaths: group.filePaths,
            keptPath: group.keptPath,
            focusedPath: message.focusedPath
          });
        }
        break;
      }
      case 'delete-duplicates':
        void this.deleteCopies(
          message.keptPath === undefined
            ? this.groups
            : this.groups.filter(({ keptPath }) => keptPath === message.keptPath)
        );
        break;
    }
  }

  /**
   * Chooses the file to keep in its group.
   *
   * @param filePath Path received from the webview.
   */
  private keepFile(filePath: unknown): void {
    const group = this.groups.find(({ filePaths }) => filePaths.some((candidate) => candidate === filePath));
    if (!group) {
      return;
    }

    for (const groupPath of group.filePaths) {
      this.chosenPaths.delete(groupPath);
    }
    group.keptPath = String(filePath);
    this.chosenPaths.add(group.keptPath);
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
      return 'No duplicates found';
    }

    const { length } = this.groups;
    const { count, bytes } = measureCopies(this.groups);
    return `${String(length)} ${length === 1 ? 'group' : 'groups'}, ${formatCopyCount(count)}, ${formatBytes(bytes)} recoverable`;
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
      const groups = await findDuplicateGroups([...this.gallery.getImages()], this.knownHashes, isCancelled, onProgress);
      if (isCancelled()) {
        return;
      }

      for (const group of groups) {
        group.keptPath = group.filePaths.find((filePath) => this.chosenPaths.has(filePath)) ?? group.keptPath;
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
   * Moves the copies of some groups to the trash after a confirmation, keeping one file per group.
   *
   * @param groups Groups to clean.
   */
  private async deleteCopies(groups: readonly DuplicateGroup[]): Promise<void> {
    if (groups.length === 0) {
      return;
    }

    const { count, bytes } = measureCopies(groups);
    const keptText = groups.length === 1
      ? `"${path.basename(groups[0].keptPath)}" is kept.`
      : `One file is kept in each of the ${String(groups.length)} groups.`;
    const deleteLabel = 'Move to Trash';
    const choice = await vscode.window.showWarningMessage(
      `Move ${formatCopyCount(count)} to the trash?`,
      { modal: true, detail: `${keptText} Recoverable space: ${formatBytes(bytes)}.` },
      deleteLabel
    );
    if (choice !== deleteLabel) {
      return;
    }

    const deletablePaths = new Set<string>();
    await processWithConcurrencyLimit(groups, 8, async (group) => {
      for (const filePath of await findDeletableCopies(group, this.knownHashes)) {
        deletablePaths.add(filePath);
      }
    });
    if (deletablePaths.size < count) {
      void vscode.window.showWarningMessage(
        `${formatCopyCount(count - deletablePaths.size)} not deleted: files changed since the scan.`
      );
    }

    await this.gallery.deleteImages(this.gallery.getImages().filter((image) => deletablePaths.has(image.filePath)));
  }
}

/**
 * Measures the files that can be deleted from groups.
 *
 * @param groups Duplicate groups.
 * @returns Number of copies and their total size in bytes.
 */
function measureCopies(groups: readonly DuplicateGroup[]): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  for (const group of groups) {
    count += group.filePaths.length - 1;
    bytes += (group.filePaths.length - 1) * group.size;
  }
  return { count, bytes };
}

/**
 * Formats a number of copies.
 *
 * @param count Number of copies.
 * @returns Text such as "1 copy" or "3 copies".
 */
function formatCopyCount(count: number): string {
  return `${String(count)} ${count === 1 ? 'copy' : 'copies'}`;
}
