/**
 * Gallery panel displaying the images of one folder.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { getGalleryMetadataLoadConcurrency, processWithConcurrencyLimit } from './concurrency';
import { type DuplicateGroupMessage, findDuplicateGroups } from './duplicateScan';
import {
  type GalleryImageMeta,
  getPersistedGalleryImageMeta,
  loadGalleryFileVersionInfos,
  prunePersistedGalleryImageMetas,
  removePersistedGalleryImageMeta,
  resolveGalleryImageMeta
} from './galleryCache';
import type { CompareViewMode, ImageDetailsCustomEditorProvider } from './imageDetailsEditor';
import { compareFileNames, getFileVersionInfo, getImageLoadErrorMessage, scanFolderImages } from './imageFiles';
import { getImageInspectorSettings, type ImageInspectorSettings } from './settings';
import {
  buildDuplicateResultsWebview,
  buildErrorWebview,
  buildFolderGalleryLoadingWebview,
  buildFolderGalleryWebview
} from './webview';

/**
 * Manages WebviewPanel instances for folder image galleries.
 * One panel is kept alive per folder path.
 */
export class ImageFolderGalleryPanel {
  static readonly viewType = 'imageInspector.folderGallery';
  private static readonly activePanels = new Map<string, ImageFolderGalleryPanel>();
  private readonly panel: vscode.WebviewPanel;
  private readonly folderUri: vscode.Uri;
  private readonly extensionUri: vscode.Uri;
  private readonly imageFiles: GalleryImageMeta[];
  private readonly panelDisposables: vscode.Disposable[] = [];
  private duplicateResultsPanel: vscode.WebviewPanel | undefined;
  private isDisposed = false;
  /** Incremented when `imageFiles` changes, so the webview can tell whether its copy is current. */
  private imagesRevision = 0;
  private refreshGeneration = 0;
  private duplicateScanGeneration = 0;
  private duplicateScanRunning = false;
  private duplicateScanProgress: { active: boolean; completed: number; total: number; label: string } = {
    active: false,
    completed: 0,
    total: 0,
    label: 'Scanning files...'
  };
  private duplicateScanStatus = 'Idle';
  private duplicateGroups: DuplicateGroupMessage[] = [];

  /**
   * Opens or reveals the gallery panel for the given folder.
   *
   * @param folderUri URI of the folder to display images from.
   * @param context Extension context.
   * @param provider Shared image details provider used to open comparisons.
   */
  static async open(
    folderUri: vscode.Uri,
    context: vscode.ExtensionContext,
    provider: ImageDetailsCustomEditorProvider,
    restoredPanel?: vscode.WebviewPanel
  ): Promise<void> {
    const folderPath = folderUri.fsPath;
    const existing = ImageFolderGalleryPanel.activePanels.get(folderPath);
    if (existing) {
      if (restoredPanel) {
        restoredPanel.dispose();
        return;
      }

      existing.panel.reveal();
      void existing.refreshFromSettings(getImageInspectorSettings());
      return;
    }

    const instance = new ImageFolderGalleryPanel(folderUri, context, provider, restoredPanel);
    ImageFolderGalleryPanel.activePanels.set(folderPath, instance);

    try {
      await instance.initializeGalleryContent();
    } catch (error) {
      if (!instance.isDisposed) {
        instance.panel.title = `Gallery: ${path.basename(folderPath)}`;
        instance.panel.webview.html = buildErrorWebview(getImageLoadErrorMessage(folderPath, error));
      }
      ImageFolderGalleryPanel.activePanels.delete(folderPath);
    }
  }

  /**
   * Refreshes runtime settings for all opened gallery panels.
   */
  static refreshActivePanelsFromConfiguration(): void {
    const settings = getImageInspectorSettings();

    for (const panel of ImageFolderGalleryPanel.activePanels.values()) {
      void panel.refreshFromSettings(settings);
    }
  }

  /**
   * Requests deletion of selected images in the currently active gallery panel.
   * @returns True when a gallery panel was targeted.
   */
  static async requestDeleteSelectedInActivePanel(): Promise<boolean> {
    for (const galleryPanel of ImageFolderGalleryPanel.activePanels.values()) {
      if (!galleryPanel.panel.active || galleryPanel.isDisposed) {
        continue;
      }

      await galleryPanel.panel.webview.postMessage({ type: 'trigger-delete-selected' });
      return true;
    }

    return false;
  }

  /**
   * Notifies gallery panels that an image file has been modified.
   * Updates the thumbnail and metadata in any gallery panel showing the file's folder.
   *
   * @param changedFilePath Absolute path to the image file that was modified.
   */
  static async notifyImageFileChanged(changedFilePath: string): Promise<void> {
    const parentFolder = path.dirname(changedFilePath);
    const galleryPanel = ImageFolderGalleryPanel.activePanels.get(parentFolder);
    if (!galleryPanel || galleryPanel.isDisposed) {
      return;
    }

    try {
      const fileVersionInfo = await getFileVersionInfo(changedFilePath);
      const updatedMeta = await resolveGalleryImageMeta(parentFolder, changedFilePath, fileVersionInfo);

      const currentIndex = galleryPanel.imageFiles.findIndex((img) => img.filePath === changedFilePath);
      if (currentIndex === -1) {
        return;
      }

      updatedMeta.sortMtimeMs = galleryPanel.imageFiles[currentIndex]?.sortMtimeMs
        ?? galleryPanel.imageFiles[currentIndex]?.mtimeMs
        ?? fileVersionInfo.mtimeMs;

      await galleryPanel.updateImage(currentIndex, updatedMeta);
    } catch {
      // Silently ignore errors while notifying the gallery.
    }
  }

  /**
   * Loads the folder images and progressively enriches the gallery metadata.
   */
  private async initializeGalleryContent(): Promise<void> {
    const folderPath = this.folderUri.fsPath;
    const imagePaths = await scanFolderImages(folderPath);

    if (this.isDisposed) {
      return;
    }

    await prunePersistedGalleryImageMetas(folderPath, imagePaths);
    const versionInfoByPath = await loadGalleryFileVersionInfos(imagePaths);
    const initialImageFiles: GalleryImageMeta[] = [];
    const pendingImagePaths: string[] = [];

    for (const filePath of imagePaths) {
      const fileVersionInfo = versionInfoByPath.get(filePath);
      if (!fileVersionInfo) {
        continue;
      }

      const persistedMeta = await getPersistedGalleryImageMeta(folderPath, filePath, fileVersionInfo);
      if (persistedMeta) {
        initialImageFiles.push(persistedMeta);
        continue;
      }

      pendingImagePaths.push(filePath);
      initialImageFiles.push({
        src: '',
        thumbUrl: '',
        filePath,
        name: path.basename(filePath),
        type: 'Loading...',
        size: 0,
        width: 0,
        height: 0,
        mtimeMs: fileVersionInfo.mtimeMs,
        sortMtimeMs: fileVersionInfo.mtimeMs
      });
    }

    this.imageFiles.length = 0;
    this.imageFiles.push(...initialImageFiles);

    const settings = getImageInspectorSettings();
    this.panel.title = `Gallery: ${path.basename(folderPath)}`;
    this.panel.webview.html = buildFolderGalleryWebview(
      this.panel.webview,
      folderPath,
      this.imageFiles,
      this.extensionUri,
      {
        themeAccentRgb: settings.themeAccentRgb,
        initialProgress: {
          active: pendingImagePaths.length > 0,
          completed: initialImageFiles.length - pendingImagePaths.length,
          total: initialImageFiles.length,
          label: 'Loading gallery metadata...'
        }
      }
    );

    const initialRefreshGeneration = this.refreshGeneration;
    const initialTotal = this.imageFiles.length;
    let initialCompleted = initialTotal - pendingImagePaths.length;
    const postInitialProgress = (force = false): void => {
      if (this.isDisposed || initialRefreshGeneration !== this.refreshGeneration) {
        return;
      }

      if (!force && initialCompleted < initialTotal && initialCompleted % 8 !== 0) {
        return;
      }

      void this.panel.webview.postMessage({
        type: 'gallery-load-progress',
        active: initialCompleted < initialTotal,
        completed: initialCompleted,
        total: initialTotal,
        label: 'Loading gallery metadata...'
      });
    };

    postInitialProgress(true);
    if (initialTotal === 0) {
      void this.panel.webview.postMessage({
        type: 'gallery-load-progress',
        active: false,
        completed: 0,
        total: 0,
        label: 'Loading gallery metadata...'
      });
      return;
    }

    if (pendingImagePaths.length === 0) {
      void this.panel.webview.postMessage({
        type: 'gallery-load-progress',
        active: false,
        completed: initialTotal,
        total: initialTotal,
        label: 'Loading gallery metadata...'
      });
      return;
    }

    const metadataLoadConcurrency = getGalleryMetadataLoadConcurrency();

    void processWithConcurrencyLimit(pendingImagePaths, metadataLoadConcurrency, async (filePath) => {
      try {
        if (this.isDisposed || initialRefreshGeneration !== this.refreshGeneration) {
          return;
        }

        const fileVersionInfo = versionInfoByPath.get(filePath);
        if (!fileVersionInfo) {
          return;
        }

        const updatedMeta = await resolveGalleryImageMeta(folderPath, filePath, fileVersionInfo);

        if (this.isDisposed || initialRefreshGeneration !== this.refreshGeneration) {
          return;
        }

        const currentIndex = this.imageFiles.findIndex((img) => img.filePath === filePath);
        if (currentIndex === -1) {
          return;
        }

        void this.updateImage(currentIndex, updatedMeta);
      } catch {
        // On error, keep placeholder metadata.
      } finally {
        initialCompleted += 1;
        postInitialProgress(initialCompleted >= initialTotal);
      }
    });
  }

  /**
   * Replaces the metadata of one image and forwards it to the webview.
   *
   * @param index Index of the image in the gallery.
   * @param meta New image metadata.
   */
  private async updateImage(index: number, meta: GalleryImageMeta): Promise<void> {
    this.imageFiles[index] = meta;
    this.imagesRevision += 1;
    await this.panel.webview.postMessage({
      type: 'update-image-meta',
      index,
      filePath: meta.filePath,
      meta,
      revision: this.imagesRevision
    });
  }

  /**
   * Sends runtime settings updates to the gallery webview.
   * @param settings Current extension settings.
   */
  private async refreshFromSettings(settings: ImageInspectorSettings): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    await this.panel.webview.postMessage({
      type: 'update-settings',
      settings: {
        themeAccentRgb: settings.themeAccentRgb
      }
    });

    if (this.duplicateResultsPanel) {
      await this.duplicateResultsPanel.webview.postMessage({
        type: 'update-settings',
        settings: {
          themeAccentRgb: settings.themeAccentRgb
        }
      });
    }
  }

  /**
   * Moves gallery images to the trash, offering a permanent deletion when the trash is unavailable.
   *
   * The webview removes the tiles before sending its request, so the host list is updated right
   * away as well. This keeps indexes aligned on both sides while files are being deleted.
   *
   * @param rawFilePaths File paths received from the webview.
   */
  private async deleteGalleryImages(rawFilePaths: readonly unknown[]): Promise<void> {
    const requestedPaths = new Set(rawFilePaths);
    const imagesToDelete = this.imageFiles.filter((image) => requestedPaths.has(image.filePath));
    if (imagesToDelete.length === 0) {
      return;
    }

    const remainingImages = this.imageFiles.filter((image) => !requestedPaths.has(image.filePath));
    this.imageFiles.splice(0, this.imageFiles.length, ...remainingImages);
    this.imagesRevision += 1;

    let failedImages = await this.deleteImageFiles(imagesToDelete, true);
    if (failedImages.length > 0) {
      const deleteLabel = 'Delete Permanently';
      const target = failedImages.length === 1 ? `"${failedImages[0].name}"` : `${String(failedImages.length)} images`;
      const choice = await vscode.window.showWarningMessage(
        `Unable to move ${target} to the trash. Delete permanently instead?`,
        { modal: true, detail: 'This action cannot be undone.' },
        deleteLabel
      );

      if (choice === deleteLabel) {
        failedImages = await this.deleteImageFiles(failedImages, false);
        if (failedImages.length > 0) {
          void vscode.window.showErrorMessage(
            `Unable to delete: ${failedImages.map((image) => image.name).join(', ')}`
          );
        }
      }
    }

    if (failedImages.length === 0 || this.isDisposed) {
      return;
    }

    // Put the images that still exist back into the gallery.
    this.imageFiles.push(...failedImages);
    this.imageFiles.sort((left, right) => compareFileNames(left.name, right.name));
    this.imagesRevision += 1;
    await this.panel.webview.postMessage({
      type: 'gallery-data',
      images: this.imageFiles,
      revision: this.imagesRevision,
      resetSelection: true
    });
  }

  /**
   * Deletes image files and their persisted gallery metadata.
   *
   * @param images Gallery images to delete.
   * @param useTrash Whether files go to the system trash instead of being erased.
   * @returns Images that could not be deleted.
   */
  private async deleteImageFiles(images: readonly GalleryImageMeta[], useTrash: boolean): Promise<GalleryImageMeta[]> {
    const failedImages: GalleryImageMeta[] = [];
    await processWithConcurrencyLimit(images, 4, async (image) => {
      try {
        await vscode.workspace.fs.delete(vscode.Uri.file(image.filePath), { useTrash });
      } catch (error) {
        if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
          return;
        }

        console.error('[ImageInspector] Failed to delete image file', image.filePath, error);
        failedImages.push(image);
        return;
      }

      await removePersistedGalleryImageMeta(this.folderUri.fsPath, image.filePath);
    });

    return failedImages;
  }

  /**
   * Posts a duplicate-related message to gallery and duplicate-results webviews.
   *
   * @param message Message payload to send.
   */
  private async postDuplicateMessage(message: Record<string, unknown>): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    await this.panel.webview.postMessage(message);
    if (this.duplicateResultsPanel) {
      await this.duplicateResultsPanel.webview.postMessage(message);
    }
  }

  /**
   * Sends the current duplicate scan state snapshot to the duplicate-results panel.
   */
  private async postDuplicatePanelState(): Promise<void> {
    if (!this.duplicateResultsPanel || this.isDisposed) {
      return;
    }

    await this.duplicateResultsPanel.webview.postMessage({
      type: 'duplicate-panel-state',
      state: {
        isRunning: this.duplicateScanRunning,
        status: this.duplicateScanStatus,
        progress: this.duplicateScanProgress,
        groups: this.duplicateGroups
      }
    });
  }

  /**
   * Opens or reveals the external duplicate-results panel.
   */
  private openDuplicateResultsPanel(): void {
    if (this.duplicateResultsPanel) {
      this.duplicateResultsPanel.reveal(vscode.ViewColumn.Beside, true);
      void this.refreshFromSettings(getImageInspectorSettings());
      void this.postDuplicatePanelState();
      return;
    }

    const folderName = path.basename(this.folderUri.fsPath);
    this.duplicateResultsPanel = vscode.window.createWebviewPanel(
      'imageInspector.duplicateResults',
      `Duplicates: ${folderName}`,
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'media'),
          vscode.Uri.file(this.folderUri.fsPath)
        ]
      }
    );

    const settings = getImageInspectorSettings();

    this.duplicateResultsPanel.webview.html = buildDuplicateResultsWebview(
      this.duplicateResultsPanel.webview,
      this.folderUri.fsPath,
      this.extensionUri,
      {
        themeAccentRgb: settings.themeAccentRgb
      }
    );

    this.panelDisposables.push(this.duplicateResultsPanel.webview.onDidReceiveMessage((rawMessage: unknown) => {
      if (!rawMessage || typeof rawMessage !== 'object' || !('type' in rawMessage)) {
        return;
      }

      const message = rawMessage as { type: string; filePaths?: string[]; direction?: string };
      if (message.type === 'duplicate-panel-ready') {
        void this.postDuplicatePanelState();
        return;
      }

      if (message.type === 'start-duplicate-search') {
        void this.startDuplicateSearch();
        return;
      }

      if (message.type === 'select-duplicate-group' && Array.isArray(message.filePaths)) {
        void this.panel.webview.postMessage({
          type: 'select-duplicate-group',
          filePaths: message.filePaths
        });
        return;
      }

      if (message.type === 'navigate-duplicate-group' && Array.isArray(message.filePaths)) {
        void this.panel.webview.postMessage({
          type: 'navigate-duplicate-group',
          filePaths: message.filePaths,
          direction: message.direction === 'prev' ? 'prev' : 'next'
        });
      }
    }));

    this.panelDisposables.push(this.duplicateResultsPanel.onDidDispose(() => {
      this.duplicateResultsPanel = undefined;
    }));
  }

  /**
   * Runs duplicate detection and streams progress and results to the webviews.
   */
  private async startDuplicateSearch(): Promise<void> {
    this.duplicateScanGeneration += 1;
    const scanGeneration = this.duplicateScanGeneration;
    const isCancelled = (): boolean => this.isDisposed || this.duplicateScanGeneration !== scanGeneration;
    const images = [...this.imageFiles];

    /**
     * Stores the scan progress, so a panel opened later can display it.
     *
     * @param active Whether the scan is running.
     * @param completed Number of processed files.
     * @param total Number of files to process.
     * @param label Progress label.
     * @returns Progress fields to send to the webviews.
     */
    const setProgress = (active: boolean, completed: number, total: number, label: string): object => {
      this.duplicateScanProgress = { active, completed, total, label };
      return { completed, total, label };
    };

    /**
     * Stores the final status and stops the progress display.
     *
     * @param status Status displayed to the user.
     * @param total Number of processed files.
     */
    const finish = (status: string, total: number): void => {
      this.duplicateScanRunning = false;
      this.duplicateScanStatus = status;
      setProgress(false, total, total, 'Hashing candidate files...');
    };

    this.duplicateGroups = [];
    this.duplicateScanRunning = true;
    this.duplicateScanStatus = 'Scanning...';
    await this.postDuplicateMessage({
      type: 'duplicate-scan-started',
      ...setProgress(true, 0, images.length, 'Preparing duplicate scan...')
    });

    try {
      const { groups, hashedFileCount } = await findDuplicateGroups(images, isCancelled, async (completed, total) => {
        if (!isCancelled()) {
          await this.postDuplicateMessage({
            type: 'duplicate-scan-progress',
            ...setProgress(true, completed, total, 'Hashing candidate files...')
          });
        }
      });

      for (const group of groups) {
        if (isCancelled()) {
          return;
        }

        this.duplicateGroups.push(group);
        await this.postDuplicateMessage({ type: 'duplicate-group-found', group });
      }

      if (isCancelled()) {
        return;
      }

      const duplicateFileCount = groups.reduce((count, group) => count + group.fileCount, 0);
      const status = images.length < 2
        ? 'Not enough images to compare.'
        : groups.length > 0
          ? `${String(groups.length)} groups found (${String(duplicateFileCount)} files).`
          : 'No duplicates found.';
      finish(status, hashedFileCount);
      await this.postDuplicateMessage({ type: 'duplicate-scan-complete', total: hashedFileCount, status });
    } catch (error) {
      if (isCancelled()) {
        return;
      }

      finish('Scan failed', 0);
      await this.postDuplicateMessage({
        type: 'duplicate-scan-error',
        message: error instanceof Error ? error.message : 'Unable to scan for duplicates.'
      });
    }
  }

  /**
   * Creates and wires up the gallery WebviewPanel.
   *
   * @param folderUri URI of the folder being displayed.
   * @param context Extension context.
   * @param provider Shared image details provider used to open comparisons.
   * @param restoredPanel Optional panel restored by VS Code to reuse instead of creating a new one.
   */
  private constructor(
    folderUri: vscode.Uri,
    context: vscode.ExtensionContext,
    provider: ImageDetailsCustomEditorProvider,
    restoredPanel?: vscode.WebviewPanel
  ) {
    this.folderUri = folderUri;
    this.extensionUri = context.extensionUri;
    this.imageFiles = [];
    const folderName = path.basename(folderUri.fsPath);
    const settings = getImageInspectorSettings();

    const panelOptions: vscode.WebviewPanelOptions & vscode.WebviewOptions = {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [
        vscode.Uri.joinPath(context.extensionUri, 'media'),
        vscode.Uri.file(folderUri.fsPath)
      ]
    };

    if (restoredPanel) {
      this.panel = restoredPanel;
      this.panel.title = `Gallery: ${folderName} — loading...`;
      this.panel.webview.options = panelOptions;
    } else {
      this.panel = vscode.window.createWebviewPanel(
        ImageFolderGalleryPanel.viewType,
        `Gallery: ${folderName} — loading...`,
        vscode.ViewColumn.One,
        panelOptions
      );
    }

    this.panel.webview.html = buildFolderGalleryLoadingWebview(
      this.panel.webview,
      folderUri.fsPath,
      context.extensionUri,
      {
        themeAccentRgb: settings.themeAccentRgb,
        title: 'Opening gallery...',
        message: 'Scanning the folder and preparing previews.'
      }
    );

    const messageDisposable = this.panel.webview.onDidReceiveMessage(
      async (rawMessage: unknown) => {
        if (this.isDisposed) {
          return;
        }

        if (!rawMessage || typeof rawMessage !== 'object' || !('type' in rawMessage)) {
          return;
        }

        const message = rawMessage as {
          type: string;
          index?: unknown;
          revision?: unknown;
          filePaths?: unknown;
          indexes?: number[];
          mode?: unknown;
          navigationOrderIndexes?: unknown;
        };
        // Handle explicit gallery data requests from the webview.
        if (message.type === 'request-gallery-data') {
          if (message.revision !== this.imagesRevision) {
            void this.panel.webview.postMessage({
              type: 'gallery-data',
              images: this.imageFiles,
              revision: this.imagesRevision
            });
          }
          return;
        }
        if (message.type === 'update-navigation-order') {
          provider.syncGalleryNavigationOrderForFolder(
            this.folderUri.fsPath,
            this.imageFiles,
            message.navigationOrderIndexes
          );
          return;
        }
        // Handle duplicate panel opening from the gallery toolbar.
        if (message.type === 'open-duplicate-panel') {
          this.openDuplicateResultsPanel();
          return;
        }
        // Handle duplicate search requests from gallery or duplicate panels.
        if (message.type === 'start-duplicate-search') {
          void this.startDuplicateSearch();
          return;
        }
        // Handle image removal requests.
        if (message.type === 'remove-image' && Array.isArray(message.filePaths)) {
          void this.deleteGalleryImages(message.filePaths);
          return;
        }
        // Handle comparison opening from the gallery toolbar.
        if (message.type === 'compare-images' && Array.isArray(message.indexes)) {
          const indexes = Array.from(new Set(
            message.indexes
              .filter((value): value is number => typeof value === 'number')
              .map((value) => Math.trunc(value))
              .filter((index) => index >= 0 && index < this.imageFiles.length)
          ));

          if (indexes.length !== 2) {
            void vscode.window.showInformationMessage('Select exactly 2 images in the gallery to compare them.');
            return;
          }

          const primaryImage = this.imageFiles[indexes[0]];
          const comparisonImage = this.imageFiles[indexes[1]];
          if (!primaryImage || !comparisonImage) {
            return;
          }

          const viewMode: CompareViewMode = message.mode === 'side-by-side' ? 'side-by-side' : 'split';
          void provider.openComparisonForImages(
            vscode.Uri.file(primaryImage.filePath),
            vscode.Uri.file(comparisonImage.filePath),
            viewMode
          );
          return;
        }

        // Handle image opening requests.
        if (message.type === 'open-image' && typeof message.index === 'number') {
          const index = Math.trunc(message.index);
          if (index < 0 || index >= this.imageFiles.length) {
            return;
          }
          const navigationOrderIndexes = Array.isArray(message.navigationOrderIndexes)
            ? message.navigationOrderIndexes
            : [];
          void provider.openImageFromGallery(this.imageFiles, index, navigationOrderIndexes);
        }
      }
    );
    this.panelDisposables.push(messageDisposable);

    const disposeDisposable = this.panel.onDidDispose(() => {
      this.isDisposed = true;
      this.refreshGeneration += 1;
      this.duplicateScanGeneration += 1;
      this.duplicateResultsPanel?.dispose();
      ImageFolderGalleryPanel.activePanels.delete(folderUri.fsPath);
      while (this.panelDisposables.length > 0) {
        const disposable = this.panelDisposables.pop();
        try {
          disposable?.dispose();
        } catch {
          // Ignore disposal errors during panel teardown.
        }
      }
    });
    this.panelDisposables.push(disposeDisposable);
  }
}
