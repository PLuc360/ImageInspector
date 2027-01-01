/**
 * Gallery panel displaying the images of one folder.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { getGalleryMetadataLoadConcurrency, processWithConcurrencyLimit } from './concurrency';
import { type DuplicateGroupMessage, findDuplicateGroups } from './duplicateScan';
import { watchFolderImages } from './folderWatcher';
import {
  type GalleryImageMeta,
  getPersistedGalleryImageMeta,
  loadGalleryFileVersionInfos,
  prunePersistedGalleryImageMetas,
  removePersistedGalleryImageMeta,
  resolveGalleryImageMeta
} from './galleryCache';
import { deleteImageFiles, handleImageMenuMessage } from './imageFileActions';
import type { CompareViewMode, ImageDetailsCustomEditorProvider } from './imageDetailsEditor';
import {
  compareFileNames,
  type FileVersionInfo,
  getFileVersionInfo,
  getImageLoadErrorMessage,
  scanFolderImages,
  sortByFileName
} from './imageFiles';
import { getWebviewImageSource } from './imageSources';
import { getImageInspectorSettings, type ImageInspectorSettings } from './settings';
import { getSharp } from './sharpLoader';
import {
  buildDuplicateResultsWebview,
  buildErrorWebview,
  buildFolderGalleryLoadingWebview,
  buildFolderGalleryWebview
} from './webview';

const NEW_IMAGES_BATCH_SIZE = 48;
/** Kept short: an image added while still being written is reloaded by its next change. */
const FOLDER_CHANGE_DELAY_MS = 50;

const MENU_MESSAGE_TYPES = new Set([
  'copy-image-paths', 'copy-image-result', 'rename-image', 'request-image-source', 'reveal-image'
]);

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
  /** Paths being deleted from the gallery, whose files may still exist. */
  private readonly pendingDeletions = new Set<string>();
  /** Initial load followed by folder synchronizations, run one at a time. */
  private folderTask: Promise<void> = Promise.resolve();
  /** Reported images waiting for the next folder synchronization. */
  private reportedPaths = new Set<string>();
  private refreshGeneration = 0;
  private duplicateScanGeneration = 0;
  private duplicateScanRunning = false;
  private duplicateScanProgress: { active: boolean; completed: number; total: number; label: string } = {
    active: false,
    completed: 0,
    total: 0,
    label: 'Scanning files...'
  };
  private duplicateScanStatus = 'Not scanned';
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
      instance.panelDisposables.push(watchFolderImages(
        folderPath,
        FOLDER_CHANGE_DELAY_MS,
        (filePaths) => instance.scheduleFolderSync(filePaths)
      ));
      instance.folderTask = instance.initializeGalleryContent();
      await instance.folderTask;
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
    await ImageFolderGalleryPanel.activePanels.get(path.dirname(changedFilePath))?.refreshImage(changedFilePath);
  }

  /**
   * Selects an image in the gallery of its folder, when this gallery is open.
   *
   * @param filePath Absolute image file path.
   */
  static selectImage(filePath: string): void {
    const gallery = ImageFolderGalleryPanel.activePanels.get(path.dirname(filePath));
    void gallery?.panel.webview.postMessage({ type: 'select-image', filePath });
  }

  /**
   * Deletes an image displayed outside the gallery, and removes it from the gallery of its folder.
   *
   * @param filePath Absolute image file path.
   * @returns True when the file no longer exists.
   */
  static async deleteImage(filePath: string): Promise<boolean> {
    const gallery = ImageFolderGalleryPanel.activePanels.get(path.dirname(filePath));
    const image = gallery?.imageFiles.find((candidate) => candidate.filePath === filePath);
    if (!gallery || !image) {
      return (await deleteImageFiles([filePath])).length === 0;
    }

    gallery.pendingDeletions.add(filePath);
    await gallery.updateImageList([filePath], []);
    const failedImages = await gallery.deleteFiles([image]);
    gallery.pendingDeletions.delete(filePath);
    if (failedImages.length > 0 && !gallery.isDisposed) {
      await gallery.updateImageList([], failedImages);
    }

    return failedImages.length === 0;
  }

  /**
   * Reloads the metadata and thumbnail of one image, keeping its position when sorted by date.
   *
   * @param filePath Absolute image file path.
   */
  private async refreshImage(filePath: string): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    try {
      const fileVersionInfo = await getFileVersionInfo(filePath);
      const updatedMeta = await resolveGalleryImageMeta(this.folderUri.fsPath, filePath, fileVersionInfo);

      const currentIndex = this.imageFiles.findIndex((image) => image.filePath === filePath);
      if (currentIndex === -1 || this.isDisposed) {
        return;
      }

      const { sortMtimeMs, mtimeMs } = this.imageFiles[currentIndex];
      await this.updateImage(currentIndex, { ...updatedMeta, sortMtimeMs: sortMtimeMs ?? mtimeMs });
    } catch {
      // The file disappeared: the next folder synchronization removes it.
    }
  }

  /**
   * Builds gallery entries from the disk cache, with placeholders for images not loaded yet.
   *
   * @param imagePaths Absolute image file paths.
   * @param versionInfoByPath Version of each existing file.
   * @returns Gallery entries, and the paths of the placeholders.
   */
  private async createGalleryEntries(
    imagePaths: readonly string[],
    versionInfoByPath: ReadonlyMap<string, FileVersionInfo>
  ): Promise<{ images: GalleryImageMeta[]; pendingImagePaths: string[] }> {
    const images: GalleryImageMeta[] = [];
    const pendingImagePaths: string[] = [];

    for (const filePath of imagePaths) {
      const fileVersionInfo = versionInfoByPath.get(filePath);
      if (!fileVersionInfo) {
        continue;
      }

      const persistedMeta = await getPersistedGalleryImageMeta(this.folderUri.fsPath, filePath, fileVersionInfo);
      if (persistedMeta) {
        images.push(persistedMeta);
        continue;
      }

      pendingImagePaths.push(filePath);
      images.push({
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

    return { images, pendingImagePaths };
  }

  /**
   * Queues a synchronization with the folder content, unless one is already waiting to start.
   *
   * @param reportedPaths Images reported as added, modified or removed.
   */
  private scheduleFolderSync(reportedPaths: readonly string[]): void {
    const isSyncQueued = this.reportedPaths.size > 0;
    for (const filePath of reportedPaths) {
      this.reportedPaths.add(filePath);
    }
    if (isSyncQueued) {
      return;
    }

    this.folderTask = this.folderTask
      .catch(() => {
        // The initial load reports its own errors.
      })
      .then(() => {
        const filePaths = Array.from(this.reportedPaths);
        this.reportedPaths.clear();
        return this.syncWithFolder(filePaths);
      })
      .catch(() => {
        // The folder is unavailable: keep the current images until its next change.
      });
  }

  /**
   * Applies files added, modified or removed outside the extension to the gallery.
   *
   * New images are loaded before being displayed, in batches: placeholders would disable the
   * virtualization of large galleries.
   *
   * @param reportedPaths Images reported as added, modified or removed.
   */
  private async syncWithFolder(reportedPaths: readonly string[]): Promise<void> {
    const folderPath = this.folderUri.fsPath;
    const imagePaths = await scanFolderImages(folderPath);
    const existingPaths = new Set(imagePaths);
    const imagesByPath = new Map(this.imageFiles.map((image) => [image.filePath, image]));
    let removedPaths = this.imageFiles.map((image) => image.filePath).filter((filePath) => !existingPaths.has(filePath));

    const newPaths = sortByFileName(imagePaths.filter((filePath) => !imagesByPath.has(filePath)));
    for (let start = 0; start === 0 || start < newPaths.length; start += NEW_IMAGES_BATCH_SIZE) {
      const addedImages: GalleryImageMeta[] = [];
      await processWithConcurrencyLimit(
        newPaths.slice(start, start + NEW_IMAGES_BATCH_SIZE),
        getGalleryMetadataLoadConcurrency(),
        async (filePath) => {
          try {
            addedImages.push(await resolveGalleryImageMeta(folderPath, filePath, await getFileVersionInfo(filePath)));
          } catch {
            // The file disappeared meanwhile.
          }
        }
      );
      if (this.isDisposed) {
        return;
      }

      await this.updateImageList(removedPaths, addedImages);
      removedPaths = [];
    }

    await processWithConcurrencyLimit(reportedPaths, getGalleryMetadataLoadConcurrency(), async (filePath) => {
      const image = imagesByPath.get(filePath);
      const version = image && existingPaths.has(filePath)
        ? await getFileVersionInfo(filePath).catch(() => undefined)
        : undefined;
      // An unreadable image may only have been locked by the program writing it.
      if (version && (
        version.mtimeMs !== image?.mtimeMs || version.sizeBytes !== image.size || image.type === 'Unknown'
      )) {
        await this.refreshImage(filePath);
      }
    });
  }

  /**
   * Removes and adds images, and sends only the differences to the webview.
   *
   * @param removedPaths Images to remove.
   * @param newImages Images to add, unless they are being deleted from the gallery.
   */
  private async updateImageList(removedPaths: readonly string[], newImages: readonly GalleryImageMeta[]): Promise<void> {
    const removed = new Set(removedPaths);
    const remainingImages = this.imageFiles.filter((image) => !removed.has(image.filePath));
    // Deletions requested from the gallery may have started or failed since the folder was read.
    const currentPaths = new Set(remainingImages.map((image) => image.filePath));
    const addedImages = new Set(newImages.filter(({ filePath }) => (
      !currentPaths.has(filePath) && !this.pendingDeletions.has(filePath)
    )));
    if (addedImages.size === 0 && remainingImages.length === this.imageFiles.length) {
      return;
    }

    this.imageFiles.splice(0, this.imageFiles.length, ...remainingImages, ...addedImages);
    this.imageFiles.sort((left, right) => compareFileNames(left.name, right.name));
    this.imagesRevision += 1;
    void this.panel.webview.postMessage({
      type: 'update-image-list',
      removedPaths,
      added: this.imageFiles.flatMap((image, index) => (addedImages.has(image) ? [{ index, image }] : [])),
      revision: this.imagesRevision
    });

    for (const filePath of removedPaths) {
      await removePersistedGalleryImageMeta(this.folderUri.fsPath, filePath);
    }
  }

  /**
   * Loads the folder images and progressively enriches the gallery metadata.
   */
  private async initializeGalleryContent(): Promise<void> {
    const folderPath = this.folderUri.fsPath;
    const imagePaths = sortByFileName(await scanFolderImages(folderPath));

    if (this.isDisposed) {
      return;
    }

    await prunePersistedGalleryImageMetas(folderPath, imagePaths);
    const versionInfoByPath = await loadGalleryFileVersionInfos(imagePaths);
    const { images, pendingImagePaths } = await this.createGalleryEntries(imagePaths, versionInfoByPath);
    this.imageFiles.push(...images);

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
          completed: images.length - pendingImagePaths.length,
          total: images.length,
          label: 'Loading gallery metadata...'
        }
      }
    );

    // Load the native module now, so the first image added later appears without delay.
    void getSharp().catch(() => {
      // Reported when an image is loaded.
    });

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
      await this.refreshImage(filePath);
      initialCompleted += 1;
      postInitialProgress(initialCompleted >= initialTotal);
    });
  }

  /**
   * Sends all images to the webview.
   *
   * @param resetSelection Whether the webview clears its selection.
   */
  private async postImages(resetSelection = false): Promise<void> {
    await this.panel.webview.postMessage({
      type: 'gallery-data',
      images: this.imageFiles,
      revision: this.imagesRevision,
      resetSelection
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
   * @param webviewRevision Revision of the images the webview displayed before the deletion.
   */
  private async deleteGalleryImages(rawFilePaths: readonly unknown[], webviewRevision: unknown): Promise<void> {
    const isWebviewCurrent = webviewRevision === this.imagesRevision;
    // The webview counts its own deletion the same way.
    this.imagesRevision += 1;
    const requestedPaths = new Set(rawFilePaths);
    const imagesToDelete = this.imageFiles.filter((image) => requestedPaths.has(image.filePath));
    if (imagesToDelete.length === 0) {
      return;
    }

    const remainingImages = this.imageFiles.filter((image) => !requestedPaths.has(image.filePath));
    this.imageFiles.splice(0, this.imageFiles.length, ...remainingImages);
    if (!isWebviewCurrent) {
      // A list sent meanwhile may have brought the deleted tiles back.
      void this.postImages();
    }

    for (const image of imagesToDelete) {
      this.pendingDeletions.add(image.filePath);
    }

    const failedImages = await this.deleteFiles(imagesToDelete);
    for (const image of imagesToDelete) {
      this.pendingDeletions.delete(image.filePath);
    }

    if (failedImages.length === 0 || this.isDisposed) {
      return;
    }

    // Put the images that still exist back into the gallery.
    this.imageFiles.push(...failedImages);
    this.imageFiles.sort((left, right) => compareFileNames(left.name, right.name));
    this.imagesRevision += 1;
    await this.postImages(true);
  }

  /**
   * Deletes image files and their persisted gallery metadata.
   *
   * @param images Gallery images to delete.
   * @returns Images that still exist.
   */
  private async deleteFiles(images: readonly GalleryImageMeta[]): Promise<GalleryImageMeta[]> {
    const failedPaths = new Set(await deleteImageFiles(images.map((image) => image.filePath)));
    for (const { filePath } of images) {
      if (!failedPaths.has(filePath)) {
        await removePersistedGalleryImageMeta(this.folderUri.fsPath, filePath);
      }
    }

    return images.filter((image) => failedPaths.has(image.filePath));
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
        ? 'Not enough images to compare'
        : groups.length > 0
          ? `${String(groups.length)} ${groups.length === 1 ? 'group' : 'groups'}, ${String(duplicateFileCount)} files`
          : 'No duplicates found';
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
          error?: unknown;
          navigationOrderIndexes?: unknown;
        };
        // Handle explicit gallery data requests from the webview.
        if (message.type === 'request-gallery-data') {
          if (message.revision !== this.imagesRevision) {
            void this.postImages();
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
          void this.deleteGalleryImages(message.filePaths, message.revision);
          return;
        }
        // Handle the context menu.
        if (MENU_MESSAGE_TYPES.has(message.type)) {
          const requestedPaths = Array.isArray(message.filePaths) ? message.filePaths : [];
          const galleryPaths = new Set(this.imageFiles.map((image) => image.filePath));
          const filePaths = requestedPaths.filter((filePath): filePath is string => galleryPaths.has(filePath));
          if (message.type === 'rename-image' && filePaths.length === 1) {
            void provider.renameImage(filePaths[0]);
          } else if (message.type === 'request-image-source' && filePaths.length === 1) {
            const [filePath] = filePaths;
            const source = await getFileVersionInfo(filePath)
              .then((version) => getWebviewImageSource(this.panel.webview, filePath, version))
              .catch(() => '');
            void this.panel.webview.postMessage({ type: 'image-source', filePath, source });
          } else {
            await handleImageMenuMessage(message, filePaths);
          }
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
