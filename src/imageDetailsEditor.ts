/**
 * Custom editor displaying one image.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { EditHistory, type HistoryKind } from './editHistory';
import { invalidateFileCaches } from './fileCache';
import { getNodeLikeErrorCode, writeEditedImageFile } from './fileWriting';
import { ImageFolderGalleryPanel } from './folderGalleryPanel';
import { watchFolderImages } from './folderWatcher';
import { getIcoGalleryItems } from './icoFile';
import { getImageDetails } from './imageDetails';
import { type CropBounds, editRasterImage, type ImageEditOperation } from './imageEditing';
import { handleImageMenuMessage, promptImageRename } from './imageFileActions';
import {
  formatBytes,
  getFileVersionInfo,
  getImageLoadErrorMessage,
  getLowercaseExtension,
  SUPPORTED_IMAGE_FILTER_EXTENSIONS
} from './imageFiles';
import { getWebviewImageSource } from './imageSources';
import { clampInteger, getImageInspectorSettings, isPipetteColorFormat } from './settings';
import { getSharp } from './sharpLoader';
import { mirrorSvgFile, rotateSvgFile } from './svgEditing';
import { buildCustomEditorWebview, buildErrorWebview, type CompareViewMode, type ComparisonViewModel } from './webview';

/** Long enough to avoid displaying a file that is still being written. */
const FILE_CHANGE_DELAY_MS = 300;

/**
 * Validates and normalizes crop bounds received from the webview.
 *
 * @param bounds Candidate crop bounds payload.
 * @returns Sanitized crop bounds, or undefined when invalid.
 */
function sanitizeCropBounds(bounds: CropBounds | undefined): CropBounds | undefined {
  if (!bounds) {
    return undefined;
  }

  const left = Math.round(bounds.left);
  const top = Math.round(bounds.top);
  const width = Math.round(bounds.width);
  const height = Math.round(bounds.height);
  if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return undefined;
  }

  if (left < 0 || top < 0 || width <= 0 || height <= 0) {
    return undefined;
  }

  return { left, top, width, height };
}

/** Image compared to the one displayed in a panel, and how it is displayed. */
interface PanelComparison extends Pick<ComparisonViewModel, 'mode' | 'orientation'> {
  uri: vscode.Uri;
}

/**
 * Reads a comparison mode received from the webview.
 *
 * @param mode Candidate mode.
 * @returns Comparison mode, or undefined when invalid.
 */
function parseCompareViewMode(mode: unknown): CompareViewMode | undefined {
  return mode === 'split' || mode === 'side-by-side' || mode === 'difference' ? mode : undefined;
}

/**
 * Minimal custom document implementation for the image preview editor.
 */
class ImageCustomDocument implements vscode.CustomDocument {
  uri: vscode.Uri;

  /**
   * Creates a custom document wrapper for one image URI.
   *
   * @param uri Image document URI.
   */
  constructor(uri: vscode.Uri) {
    this.uri = uri;
  }

  /**
   * Releases document resources.
   */
  dispose(): void {}
}

/**
 * Provides the custom readonly editor used by Image Inspector previews.
 */
export class ImageDetailsCustomEditorProvider implements vscode.CustomReadonlyEditorProvider<ImageCustomDocument> {
  public static readonly viewType = 'imageInspector.previewEditor';
  private readonly context: vscode.ExtensionContext;
  private activePanel: vscode.WebviewPanel | undefined;
  private readonly openPanels = new Map<vscode.WebviewPanel, vscode.Uri>();
  /** Image each tab was opened for: VS Code closes or replaces the tab when this file is deleted or renamed. */
  private readonly documentPathByPanel = new WeakMap<vscode.WebviewPanel, string>();
  private readonly editQueueByFilePath = new Map<string, Promise<void>>();
  private readonly editHistory = new EditHistory();
  private readonly renderedVersionByPanel = new Map<vscode.WebviewPanel, string>();
  /** Restores the comparison when a page is rendered again, for example after a saved edit. */
  private readonly comparisonByPanel = new WeakMap<vscode.WebviewPanel, PanelComparison>();
  private readonly galleryNavigationByPanel = new Map<vscode.WebviewPanel, { orderedFilePaths: string[]; currentPosition: number }>();
  /** Watched folder of each panel. */
  private readonly folderByPanel = new Map<vscode.WebviewPanel, { folderPath: string; watcher: vscode.Disposable }>();
  private readonly pendingGalleryNavigationByUri = new Map<string, { orderedFilePaths: string[]; currentPosition: number }>();

  /**
   * Creates the shared editor provider instance.
   *
   * @param context Extension context used to resolve resources.
   */
  constructor(context: vscode.ExtensionContext) {
    this.context = context;
  }

  /**
   * Opens the backing custom document for an image file.
   *
   * @param uri Image URI requested by VS Code.
   * @param openContext Additional open metadata from VS Code.
   * @param token Cancellation token.
   * @returns Custom document wrapper bound to the image URI.
   */
  async openCustomDocument(
    uri: vscode.Uri,
    openContext: vscode.CustomDocumentOpenContext,
    token: vscode.CancellationToken
  ): Promise<ImageCustomDocument> {
    void openContext;
    void token;
    return new ImageCustomDocument(uri);
  }

  /**
   * Resolves and displays the custom editor for an image file.
   * @param document The custom document representing the image.
   * @param webviewPanel The webview panel to display content.
   * @param token Cancellation token.
   */
  async resolveCustomEditor(
    document: ImageCustomDocument,
    webviewPanel: vscode.WebviewPanel,
    token: vscode.CancellationToken
  ): Promise<void> {
    try {
      const pendingNavigationState = this.pendingGalleryNavigationByUri.get(document.uri.toString());
      if (pendingNavigationState) {
        this.galleryNavigationByPanel.set(webviewPanel, pendingNavigationState);
        this.pendingGalleryNavigationByUri.delete(document.uri.toString());
      } else {
        this.galleryNavigationByPanel.delete(webviewPanel);
      }

      this.followImageFolder(webviewPanel, document.uri);
      await this.renderPanelContent(webviewPanel, document.uri);

      const isNewPanel = !this.openPanels.has(webviewPanel);
      this.openPanels.set(webviewPanel, document.uri);
      this.documentPathByPanel.set(webviewPanel, document.uri.fsPath);
      this.activePanel = webviewPanel;

      if (isNewPanel) {
        webviewPanel.webview.onDidReceiveMessage((message: unknown) => {
          if (!message || typeof message !== 'object' || !('type' in message)) {
            return;
          }

          const webviewMessage = message as { type: string; direction?: string; axis?: string; bounds?: CropBounds; value?: number; format?: unknown; filePath?: unknown; error?: unknown; mode?: unknown; orientation?: unknown };
          const currentImageUri = this.openPanels.get(webviewPanel) ?? document.uri;
          if (webviewMessage.type === 'set-auto-crop-sensitivity') {
            if (typeof webviewMessage.value === 'number' && Number.isFinite(webviewMessage.value)) {
              void vscode.workspace
                .getConfiguration('imageInspector')
                .update('autoCropSensitivity', clampInteger(webviewMessage.value, 0, 64), vscode.ConfigurationTarget.Global);
            }
            return;
          }

          if (webviewMessage.type === 'set-pipette-color-format') {
            if (isPipetteColorFormat(webviewMessage.format)) {
              void vscode.workspace
                .getConfiguration('imageInspector')
                .update('pipetteColorFormat', webviewMessage.format, vscode.ConfigurationTarget.Global);
            }
            return;
          }

          if (webviewMessage.type === 'pick-compare-image') {
            void this.promptComparisonImageForPanel(webviewPanel, currentImageUri, parseCompareViewMode(webviewMessage.mode));
            return;
          }

          if (webviewMessage.type === 'clear-compare-image') {
            this.comparisonByPanel.delete(webviewPanel);
            return;
          }

          if (webviewMessage.type === 'set-compare-view') {
            const comparison = this.comparisonByPanel.get(webviewPanel);
            if (comparison) {
              comparison.mode = parseCompareViewMode(webviewMessage.mode);
              comparison.orientation = webviewMessage.orientation === 'horizontal' ? 'horizontal' : 'vertical';
            }
            return;
          }

          if (webviewMessage.type === 'swap-compare-images') {
            this.enqueueFileEdit(currentImageUri, () => this.swapComparedImages(webviewPanel, currentImageUri));
            return;
          }

          if (webviewMessage.type === 'rotate-image') {
            this.enqueueFileEdit(currentImageUri, () => this.applyImageEdit(webviewPanel, currentImageUri, { kind: 'rotate', direction: webviewMessage.direction === 'left' ? 'left' : 'right' }));
            return;
          }

          if (webviewMessage.type === 'mirror-image') {
            this.enqueueFileEdit(currentImageUri, () => this.applyImageEdit(webviewPanel, currentImageUri, { kind: 'mirror', axis: webviewMessage.axis === 'vertical' ? 'vertical' : 'horizontal' }));
            return;
          }

          if (webviewMessage.type === 'crop-image') {
            const cropBounds = sanitizeCropBounds(webviewMessage.bounds);
            if (!cropBounds) {
              return;
            }

            this.enqueueFileEdit(currentImageUri, () => this.applyImageEdit(webviewPanel, currentImageUri, { kind: 'crop', bounds: cropBounds }));
            return;
          }

          if (webviewMessage.type === 'undo-image-edit') {
            this.enqueueFileEdit(currentImageUri, () => this.restoreImageEdit(webviewPanel, currentImageUri, 'undo'));
            return;
          }

          if (webviewMessage.type === 'redo-image-edit') {
            this.enqueueFileEdit(currentImageUri, () => this.restoreImageEdit(webviewPanel, currentImageUri, 'redo'));
            return;
          }

          if (webviewMessage.type === 'navigate-gallery-image') {
            void this.navigateGalleryImageForPanel(
              webviewPanel,
              currentImageUri,
              webviewMessage.direction === 'prev' ? 'prev' : 'next'
            );
            return;
          }

          // The next image may be loading: only act on the image the user was seeing.
          if (webviewMessage.filePath !== currentImageUri.fsPath) {
            return;
          }

          if (webviewMessage.type === 'image-displayed') {
            void this.preloadNeighborImages(webviewPanel, currentImageUri);
          } else if (webviewMessage.type === 'delete-image') {
            this.enqueueFileEdit(currentImageUri, () => this.deleteDisplayedImage(webviewPanel, currentImageUri));
          } else if (webviewMessage.type === 'rename-image') {
            void this.renameImage(currentImageUri.fsPath);
          } else {
            void handleImageMenuMessage(webviewMessage, [currentImageUri.fsPath]);
          }
        });

        webviewPanel.onDidChangeViewState((event) => {
          if (event.webviewPanel.active) {
            this.activePanel = event.webviewPanel;
          }
        });

        webviewPanel.onDidDispose(() => {
          this.renderedVersionByPanel.delete(webviewPanel);
          this.openPanels.delete(webviewPanel);
          this.galleryNavigationByPanel.delete(webviewPanel);
          if (this.activePanel === webviewPanel) {
            this.activePanel = undefined;
          }
        });
      }
    } catch (err) {
      webviewPanel.webview.html = buildErrorWebview(getImageLoadErrorMessage(document.uri.fsPath, err));
    }
  }

  /**
   * Gives a panel access to the folder of its image, and watches this folder. Galleries displaying
   * subfolders can move a panel from one folder to another.
   *
   * @param panel Panel displaying the image.
   * @param imageUri Image about to be displayed.
   */
  private followImageFolder(panel: vscode.WebviewPanel, imageUri: vscode.Uri): void {
    const folderPath = path.dirname(imageUri.fsPath);
    const previous = this.folderByPanel.get(panel);
    if (previous?.folderPath === folderPath) {
      return;
    }

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'media'),
        vscode.Uri.file(folderPath),
        ...(vscode.workspace.workspaceFolders?.map((folder) => folder.uri) ?? [])
      ]
    };

    if (previous) {
      previous.watcher.dispose();
    } else {
      panel.onDidDispose(() => {
        this.folderByPanel.get(panel)?.watcher.dispose();
        this.folderByPanel.delete(panel);
      });
    }
    this.folderByPanel.set(panel, {
      folderPath,
      watcher: watchFolderImages(
        folderPath,
        { delayMs: FILE_CHANGE_DELAY_MS, includeSubfolders: false, hasImagesIn: () => false },
        () => this.refreshModifiedImage(panel)
      )
    });
  }

  /**
   * Queues edits per file to prevent overlapping writes.
   *
   * Rapid successive toolbar clicks can trigger concurrent save attempts on the
   * same file, which may lead to transient file-lock errors on Windows.
   *
   * @param imageUri Image URI to edit.
   * @param edit Edit to run once the previous ones are finished.
   */
  private enqueueFileEdit(imageUri: vscode.Uri, edit: () => Promise<void>): void {
    const filePath = imageUri.fsPath;
    const previousTask = this.editQueueByFilePath.get(filePath) ?? Promise.resolve();

    const nextTask = previousTask
      .catch(() => {
        // Keep queue alive even if a previous operation failed.
      })
      .then(edit)
      .finally(() => {
        if (this.editQueueByFilePath.get(filePath) === nextTask) {
          this.editQueueByFilePath.delete(filePath);
        }
      });

    this.editQueueByFilePath.set(filePath, nextTask);
  }

  /**
   * Renders a panel again when its image was modified outside the extension.
   *
   * @param panel Panel displaying the image.
   */
  private refreshModifiedImage(panel: vscode.WebviewPanel): void {
    const imageUri = this.openPanels.get(panel);
    if (!imageUri) {
      return;
    }

    this.enqueueFileEdit(imageUri, async () => {
      try {
        const { key } = await getFileVersionInfo(imageUri.fsPath);
        if (this.openPanels.get(panel) === imageUri && this.renderedVersionByPanel.get(panel) !== key) {
          await this.renderPanelContent(panel, imageUri);
        }
      } catch {
        // The file was removed or is still being written: keep the displayed image until its next change.
      }
    });
  }

  /**
   * Renders the image details webview HTML for a specific panel and image.
   *
   * @param panel Target webview panel.
   * @param imageUri Image URI to render.
   */
  private async renderPanelContent(panel: vscode.WebviewPanel, imageUri: vscode.Uri): Promise<void> {
    const filePath = imageUri.fsPath;
    const settings = getImageInspectorSettings();
    const galleryNavigationState = this.galleryNavigationByPanel.get(panel);
    const navigationPosition = galleryNavigationState
      ? galleryNavigationState.orderedFilePaths.findIndex((candidatePath) => candidatePath === filePath)
      : -1;
    const hasGalleryNavigation = !!galleryNavigationState
      && navigationPosition >= 0
      && galleryNavigationState.orderedFilePaths.length > 1;
    const icoVariants = getLowercaseExtension(filePath) === '.ico'
      ? await getIcoGalleryItems(filePath)
      : [];
    const fileVersionInfo = await getFileVersionInfo(filePath);
    const details = await getImageDetails(filePath, fileVersionInfo);
    const imageSrc = await getWebviewImageSource(panel.webview, filePath, fileVersionInfo);
    const comparison = await this.getComparisonViewModel(panel);
    this.renderedVersionByPanel.set(panel, fileVersionInfo.key);

    panel.webview.html = buildCustomEditorWebview(
      panel.webview,
      imageSrc,
      details,
      this.context.extensionUri,
      {
        toolbarPosition: settings.toolbarPosition,
        themeAccentRgb: settings.themeAccentRgb,
        previewBackgroundRgb: settings.previewBackgroundRgb,
        saveEditsToOriginalFile: settings.saveEditsToOriginalFile,
        autoCropSensitivity: settings.autoCropSensitivity,
        canUndoPersistedEdit: this.editHistory.peek('undo', filePath) !== undefined,
        canRedoPersistedEdit: this.editHistory.peek('redo', filePath) !== undefined,
        icoVariants,
        comparison,
        galleryNavigation: {
          enabled: hasGalleryNavigation,
          hasPrevious: hasGalleryNavigation && navigationPosition > 0,
          hasNext: hasGalleryNavigation && navigationPosition < galleryNavigationState.orderedFilePaths.length - 1,
          positionLabel: hasGalleryNavigation
            ? `${String(navigationPosition + 1)} / ${String(galleryNavigationState.orderedFilePaths.length)}`
            : ''
        },
        pipetteColorFormat: settings.pipetteColorFormat,
        pipetteLoupeDiameter: settings.pipetteLoupeDiameter,
        pipetteLoupeVirtualResolution: settings.pipetteLoupeVirtualResolution,
        pipetteLoupeZoomAtMinImageZoom: settings.pipetteLoupeZoomAtMinImageZoom,
        pipetteLoupeZoomAtMaxImageZoom: settings.pipetteLoupeZoomAtMaxImageZoom
      }
    );
  }

  /**
   * Applies gallery navigation state to a panel.
   *
   * @param panel Target webview panel.
   * @param orderedFilePaths Gallery file paths ordered as rendered in the gallery.
   * @param currentPosition Current image position in the ordered list.
   */
  private setGalleryNavigationForPanel(
    panel: vscode.WebviewPanel,
    orderedFilePaths: string[],
    currentPosition: number
  ): void {
    const normalizedPaths = Array.from(new Set(
      orderedFilePaths
        .map((candidatePath) => String(candidatePath || '').trim())
        .filter((candidatePath) => candidatePath.length > 0)
    ));

    if (normalizedPaths.length <= 1 || currentPosition < 0 || currentPosition >= normalizedPaths.length) {
      this.galleryNavigationByPanel.delete(panel);
      return;
    }

    this.galleryNavigationByPanel.set(panel, {
      orderedFilePaths: normalizedPaths,
      currentPosition
    });
  }

  /**
   * Navigates to the previous or next image within current gallery order.
   *
   * @param panel Target webview panel.
   * @param currentImageUri Currently displayed image URI.
   * @param direction Navigation direction.
   */
  private async navigateGalleryImageForPanel(
    panel: vscode.WebviewPanel,
    currentImageUri: vscode.Uri,
    direction: 'prev' | 'next'
  ): Promise<void> {
    const navigationState = this.galleryNavigationByPanel.get(panel);
    if (!navigationState || navigationState.orderedFilePaths.length <= 1) {
      return;
    }

    const currentIndex = navigationState.orderedFilePaths.findIndex((filePath) => filePath === currentImageUri.fsPath);
    if (currentIndex < 0) {
      this.galleryNavigationByPanel.delete(panel);
      await this.renderPanelContent(panel, currentImageUri);
      this.openPanels.set(panel, currentImageUri);
      return;
    }

    const nextIndex = direction === 'prev' ? currentIndex - 1 : currentIndex + 1;
    if (nextIndex < 0 || nextIndex >= navigationState.orderedFilePaths.length) {
      return;
    }

    await this.showImageInPanel(panel, navigationState.orderedFilePaths, nextIndex);
  }

  /**
   * Displays another image of the gallery order in a panel.
   *
   * @param panel Target webview panel.
   * @param orderedFilePaths Gallery file paths ordered as rendered in the gallery.
   * @param position Position of the image to display.
   */
  private async showImageInPanel(
    panel: vscode.WebviewPanel,
    orderedFilePaths: string[],
    position: number
  ): Promise<void> {
    const imageUri = vscode.Uri.file(orderedFilePaths[position]);
    this.setGalleryNavigationForPanel(panel, orderedFilePaths, position);
    this.openPanels.set(panel, imageUri);
    this.comparisonByPanel.delete(panel);
    panel.title = path.basename(imageUri.fsPath);
    ImageFolderGalleryPanel.selectImage(imageUri.fsPath);
    this.followImageFolder(panel, imageUri);
    await this.renderPanelContent(panel, imageUri);
  }

  /**
   * Reads the metadata of the next and previous images, and converts them if needed, once the displayed one is loaded.
   *
   * @param panel Target webview panel.
   * @param imageUri Displayed image.
   */
  private async preloadNeighborImages(panel: vscode.WebviewPanel, imageUri: vscode.Uri): Promise<void> {
    const orderedFilePaths = this.galleryNavigationByPanel.get(panel)?.orderedFilePaths ?? [];
    const position = orderedFilePaths.indexOf(imageUri.fsPath);
    if (position === -1) {
      return;
    }

    for (const filePath of [orderedFilePaths[position + 1], orderedFilePaths[position - 1]]) {
      if (!filePath || this.openPanels.get(panel) !== imageUri) {
        continue;
      }

      try {
        const fileVersionInfo = await getFileVersionInfo(filePath);
        await getImageDetails(filePath, fileVersionInfo);
        await getWebviewImageSource(panel.webview, filePath, fileVersionInfo);
      } catch {
        // Errors are displayed when the user reaches this image.
      }
    }
  }

  /**
   * Opens an image in its own tab, with previous/next navigation.
   *
   * @param orderedFilePaths File paths in navigation order.
   * @param position Position of the image to open.
   * @param viewColumn Editor column, the active one by default.
   */
  private async openImageWithNavigation(
    orderedFilePaths: string[],
    position: number,
    viewColumn?: vscode.ViewColumn
  ): Promise<void> {
    const imageUri = vscode.Uri.file(orderedFilePaths[position]);
    this.pendingGalleryNavigationByUri.set(imageUri.toString(), { orderedFilePaths, currentPosition: position });
    ImageFolderGalleryPanel.selectImage(imageUri.fsPath);
    await vscode.commands.executeCommand(
      'vscode.openWith',
      imageUri,
      ImageDetailsCustomEditorProvider.viewType,
      viewColumn
    );
  }

  /**
   * Deletes the displayed image and shows the next one, or the previous one at the end.
   *
   * @param panel Panel displaying the image.
   * @param imageUri Image to delete.
   */
  private async deleteDisplayedImage(panel: vscode.WebviewPanel, imageUri: vscode.Uri): Promise<void> {
    const filePath = imageUri.fsPath;
    if (this.openPanels.get(panel)?.fsPath !== filePath) {
      return;
    }

    const orderedPaths = this.galleryNavigationByPanel.get(panel)?.orderedFilePaths ?? [];
    const position = orderedPaths.indexOf(filePath);
    const remainingPaths = orderedPaths.filter((candidatePath) => candidatePath !== filePath);
    if (position === -1 || remainingPaths.length === 0) {
      if (await ImageFolderGalleryPanel.deleteImage(filePath)) {
        panel.dispose();
      }
      return;
    }

    const nextPosition = Math.min(position, remainingPaths.length - 1);
    const nextPath = remainingPaths[nextPosition];
    try {
      if (this.documentPathByPanel.get(panel) === filePath) {
        // VS Code closes this tab with its file, so the next image needs its own.
        await this.openImageWithNavigation(remainingPaths, nextPosition, panel.viewColumn);
        panel.dispose();
      } else {
        await this.showImageInPanel(panel, remainingPaths, nextPosition);
      }
    } catch (error) {
      panel.webview.html = buildErrorWebview(getImageLoadErrorMessage(nextPath, error));
    }

    if (!await ImageFolderGalleryPanel.deleteImage(filePath)) {
      const nextPanel = this.findPanelForUri(vscode.Uri.file(nextPath));
      if (nextPanel) {
        this.updatePanelNavigation(nextPanel, orderedPaths);
      }
    }
  }

  /**
   * Asks for a new name, renames the image and updates the panels displaying it.
   *
   * @param filePath Absolute image file path.
   */
  async renameImage(filePath: string): Promise<void> {
    const newPath = await promptImageRename(filePath);
    if (!newPath) {
      return;
    }

    const imageUri = vscode.Uri.file(filePath);
    const newUri = vscode.Uri.file(newPath);
    this.enqueueFileEdit(imageUri, async () => {
      const panels = Array.from(this.openPanels)
        .filter(([, openedUri]) => openedUri.fsPath === filePath)
        .map(([panel]) => panel);
      const renamePath = (candidatePath: string): string => (candidatePath === filePath ? newPath : candidatePath);

      // VS Code replaces the tabs opened for this file: let the new ones keep the navigation.
      const replacedPanel = panels.find((panel) => this.documentPathByPanel.get(panel) === filePath);
      const replacedNavigation = replacedPanel && this.galleryNavigationByPanel.get(replacedPanel);
      if (replacedNavigation) {
        this.pendingGalleryNavigationByUri.set(newUri.toString(), {
          orderedFilePaths: replacedNavigation.orderedFilePaths.map(renamePath),
          currentPosition: replacedNavigation.currentPosition
        });
      }

      try {
        await vscode.workspace.fs.rename(imageUri, newUri, { overwrite: false });
      } catch (error) {
        this.pendingGalleryNavigationByUri.delete(newUri.toString());
        this.showEditError('Unable to rename the image.', filePath, error);
        return;
      }

      invalidateFileCaches(filePath);
      for (const navigation of this.galleryNavigationByPanel.values()) {
        navigation.orderedFilePaths = navigation.orderedFilePaths.map(renamePath);
      }
      for (const panel of this.openPanels.keys()) {
        const comparison = this.comparisonByPanel.get(panel);
        if (comparison?.uri.fsPath === filePath) {
          comparison.uri = newUri;
        }
      }
      for (const panel of panels) {
        if (this.openPanels.has(panel) && this.documentPathByPanel.get(panel) !== filePath) {
          this.openPanels.set(panel, newUri);
          panel.title = path.basename(newPath);
          await this.renderPanelContent(panel, newUri);
        }
      }
    });
  }

  /**
   * Applies one edit operation to the image file, then refreshes the panel.
   *
   * @param panel Source webview panel that triggered the action.
   * @param imageUri Image URI to edit.
   * @param operation Requested edit operation.
   */
  private async applyImageEdit(
    panel: vscode.WebviewPanel,
    imageUri: vscode.Uri,
    operation: ImageEditOperation
  ): Promise<void> {
    if (!getImageInspectorSettings().saveEditsToOriginalFile) {
      return;
    }

    const filePath = imageUri.fsPath;
    try {
      const originalBuffer = await fs.readFile(filePath);
      await writeEditedImageFile(filePath, await this.getEditedImageBuffer(filePath, originalBuffer, operation));
      this.editHistory.recordEdit(filePath, originalBuffer);
      await this.refreshEditedImage(panel, imageUri);
    } catch (error) {
      const actionLabel = operation.kind === 'rotate'
        ? 'rotated'
        : operation.kind === 'mirror'
          ? operation.axis === 'horizontal'
            ? 'mirrored horizontally'
            : 'mirrored vertically'
          : 'cropped';
      this.showEditError(`Unable to save the ${actionLabel} image.`, filePath, error);
      // The page already shows the edit, unless it was closed or moved to another image.
      if (this.openPanels.get(panel)?.fsPath === filePath) {
        void panel.webview.postMessage({ type: 'image-edit-failed' });
      }
    }
  }

  /**
   * Undoes or redoes the last saved edit of the image file, then refreshes the panel.
   *
   * @param panel Source webview panel that triggered the action.
   * @param imageUri Image URI to restore.
   * @param kind History side to restore.
   */
  private async restoreImageEdit(
    panel: vscode.WebviewPanel,
    imageUri: vscode.Uri,
    kind: HistoryKind
  ): Promise<void> {
    const filePath = imageUri.fsPath;
    const restoredBuffer = this.editHistory.peek(kind, filePath);
    if (!restoredBuffer || !getImageInspectorSettings().saveEditsToOriginalFile) {
      return;
    }

    try {
      const currentBuffer = await fs.readFile(filePath);
      await writeEditedImageFile(filePath, restoredBuffer);
      this.editHistory.recordRestore(kind, filePath, currentBuffer);
      await this.refreshEditedImage(panel, imageUri);
    } catch (error) {
      this.showEditError(`Unable to ${kind} the last saved image edit.`, filePath, error);
    }
  }

  /**
   * Updates the panel and the open gallery after an image file was rewritten.
   *
   * @param panel Panel displaying the image.
   * @param imageUri Modified image URI.
   */
  private async refreshEditedImage(panel: vscode.WebviewPanel, imageUri: vscode.Uri): Promise<void> {
    invalidateFileCaches(imageUri.fsPath);
    void ImageFolderGalleryPanel.notifyImageFileChanged(imageUri.fsPath);
    await this.renderPanelContent(panel, imageUri);
  }

  /**
   * Reports a failed edit to the user.
   *
   * @param summary Sentence describing the failed action.
   * @param filePath Absolute image file path.
   * @param error Caught error.
   */
  private showEditError(summary: string, filePath: string, error: unknown): void {
    const errorCode = getNodeLikeErrorCode(error);
    void vscode.window.showErrorMessage(
      `${summary} ${getImageLoadErrorMessage(filePath, error)}${errorCode ? ` (code: ${errorCode})` : ''} Ensure the file is writable and not locked by another application.`
    );
  }

  /**
   * Builds edited image bytes while preserving the original file format semantics.
   *
   * Raster formats keep using Sharp, whereas SVG files are rewritten as SVG markup so
   * the saved file still matches its `.svg` extension.
   *
   * @param targetPath Absolute file path of the image to edit.
   * @param originalBuffer Current file content.
   * @param operation Requested edit operation.
   * @returns Edited image payload ready to be written back to disk.
   */
  private async getEditedImageBuffer(
    targetPath: string,
    originalBuffer: Buffer,
    operation: ImageEditOperation
  ): Promise<Buffer> {
    if (getLowercaseExtension(targetPath) === '.svg') {
      if (operation.kind === 'crop') {
        throw new Error('Cropping SVG files is not supported when saving to the original file.');
      }

      return operation.kind === 'rotate'
        ? rotateSvgFile(targetPath, operation.direction)
        : mirrorSvgFile(targetPath, operation.axis);
    }

    return editRasterImage(await getSharp(), originalBuffer, operation);
  }

  /**
   * Sends a message to the currently active image inspector panel.
   * @param message Message payload consumed by the webview.
   */
  async sendZoomMessage(message: { type: string }): Promise<void> {
    if (!this.activePanel) {
      return;
    }

    await this.activePanel.webview.postMessage(message);
  }

  /**
   * Opens a picker to choose a comparison image for the active panel.
   */
  async promptComparisonImageForActivePanel(): Promise<void> {
    if (!this.activePanel) {
      void vscode.window.showInformationMessage('Open an image in Image Inspector before selecting a comparison image.');
      return;
    }

    const currentImageUri = this.openPanels.get(this.activePanel);
    if (!currentImageUri) {
      return;
    }

    await this.promptComparisonImageForPanel(this.activePanel, currentImageUri);
  }

  /**
   * Refreshes runtime settings for all opened image inspector panels.
   */
  refreshActivePanelFromConfiguration(): void {
    const settings = getImageInspectorSettings();

    for (const panel of this.openPanels.keys()) {
      void panel.webview.postMessage({
        type: 'update-settings',
        settings
      });
    }
  }

  /**
   * Opens the primary image and loads the second image in comparison mode.
   * @param primaryImageUri Base image URI shown in the viewer.
   * @param comparisonImageUri Secondary image URI used for the comparison.
   * @param viewMode Comparison mode to activate.
   * @param viewColumn Column to open the comparison in, the active one by default.
   */
  async openComparisonForImages(
    primaryImageUri: vscode.Uri,
    comparisonImageUri: vscode.Uri,
    viewMode: CompareViewMode,
    viewColumn?: vscode.ViewColumn
  ): Promise<void> {
    await vscode.commands.executeCommand(
      'vscode.openWith',
      primaryImageUri,
      ImageDetailsCustomEditorProvider.viewType,
      viewColumn
    );

    const panel = await this.waitForDocumentPanel(primaryImageUri);
    if (!panel) {
      void vscode.window.showWarningMessage('Unable to open the selected image comparison.');
      return;
    }
    if (this.openPanels.get(panel)?.fsPath !== primaryImageUri.fsPath) {
      // The tab was already open, and moved to another image. The gallery selection must not change.
      this.openPanels.set(panel, primaryImageUri);
      this.comparisonByPanel.delete(panel);
      panel.title = path.basename(primaryImageUri.fsPath);
      this.followImageFolder(panel, primaryImageUri);
      await this.renderPanelContent(panel, primaryImageUri);
    }

    await this.setComparisonImageForPanel(panel, comparisonImageUri, viewMode);
  }

  /**
   * Opens an image and preserves gallery ordering to enable prev/next navigation.
   *
   * @param imageFiles Gallery items currently known by the host.
   * @param selectedIndex Index of the image to open.
   * @param navigationOrderIndexes Gallery indexes ordered as displayed in the webview.
   */
  async openImageFromGallery(
    imageFiles: Array<{ filePath: string }>,
    selectedIndex: number,
    navigationOrderIndexes: unknown[]
  ): Promise<void> {
    const safeSelectedIndex = Math.trunc(selectedIndex);
    if (safeSelectedIndex < 0 || safeSelectedIndex >= imageFiles.length) {
      return;
    }

    const normalizedOrder = Array.from(new Set(
      navigationOrderIndexes
        .filter((index): index is number => typeof index === 'number' && Number.isInteger(index))
        .map((index) => Math.trunc(index))
        .filter((index) => index >= 0 && index < imageFiles.length)
    ));

    const fallbackOrder = imageFiles.map((_, index) => index);
    const effectiveOrder = normalizedOrder.length > 1 ? normalizedOrder : fallbackOrder;
    const currentPosition = effectiveOrder.indexOf(safeSelectedIndex);
    if (currentPosition < 0) {
      return;
    }

    const orderedFilePaths = effectiveOrder
      .map((index) => imageFiles[index]?.filePath)
      .filter((filePath): filePath is string => typeof filePath === 'string' && filePath.length > 0);

    await this.openImageWithNavigation(orderedFilePaths, currentPosition);
  }

  /**
   * Synchronizes navigation order for opened Image Details panels displaying images of a gallery.
   *
   * @param isInGallery Tells whether a file belongs to the folders of the gallery.
   * @param imageFiles Current gallery image list.
   * @param navigationOrderIndexes Indexes in current gallery rendered order.
   */
  syncGalleryNavigationOrder(
    isInGallery: (filePath: string) => boolean,
    imageFiles: Array<{ filePath: string }>,
    navigationOrderIndexes: unknown
  ): void {
    if (!Array.isArray(navigationOrderIndexes)) {
      return;
    }

    const normalizedOrder = Array.from(new Set(
      navigationOrderIndexes
        .filter((index): index is number => typeof index === 'number' && Number.isInteger(index))
        .map((index) => Math.trunc(index))
        .filter((index) => index >= 0 && index < imageFiles.length)
    ));

    const orderedFilePaths = Array.from(new Set(
      normalizedOrder
        .map((index) => imageFiles[index]?.filePath)
        .filter((filePath): filePath is string => typeof filePath === 'string' && filePath.length > 0)
    ));

    for (const [panel, openedUri] of this.openPanels.entries()) {
      if (!isInGallery(openedUri.fsPath)) {
        continue;
      }

      this.updatePanelNavigation(panel, orderedFilePaths);
    }
  }

  /**
   * Replaces the navigation order of a panel, keeping its displayed image.
   *
   * @param panel Target webview panel.
   * @param orderedFilePaths File paths in navigation order.
   */
  private updatePanelNavigation(panel: vscode.WebviewPanel, orderedFilePaths: string[]): void {
    const currentPosition = orderedFilePaths.indexOf(this.openPanels.get(panel)?.fsPath ?? '');
    const hasNavigation = currentPosition >= 0 && orderedFilePaths.length > 1;

    if (hasNavigation) {
      this.setGalleryNavigationForPanel(panel, orderedFilePaths, currentPosition);
    } else {
      this.galleryNavigationByPanel.delete(panel);
    }

    void panel.webview.postMessage({
      type: 'update-gallery-navigation',
      navigation: {
        enabled: hasNavigation,
        hasPrevious: hasNavigation && currentPosition > 0,
        hasNext: hasNavigation && currentPosition < orderedFilePaths.length - 1,
        positionLabel: hasNavigation ? `${String(currentPosition + 1)} / ${String(orderedFilePaths.length)}` : ''
      }
    });
  }

  /**
   * Finds an opened image inspector panel for the given image URI.
   * @param imageUri Image URI associated with the panel.
   * @returns Matching webview panel when available.
   */
  private findPanelForUri(imageUri: vscode.Uri): vscode.WebviewPanel | undefined {
    for (const [panel, openedUri] of this.openPanels.entries()) {
      if (openedUri.toString() === imageUri.toString()) {
        return panel;
      }
    }

    return undefined;
  }

  /**
   * Waits briefly for the tab opened for an image to be ready, whatever image it displays.
   * @param imageUri Image URI the tab was opened for.
   * @returns Resolved webview panel when it becomes available.
   */
  private async waitForDocumentPanel(imageUri: vscode.Uri): Promise<vscode.WebviewPanel | undefined> {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const panel = Array.from(this.openPanels.keys())
        .find((candidate) => this.documentPathByPanel.get(candidate) === imageUri.fsPath);
      if (panel) {
        return panel;
      }

      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    return undefined;
  }

  /**
   * Describes the comparison of a panel for its page.
   *
   * @param panel Image inspector panel.
   * @returns Comparison data, or undefined when there is none or its file can no longer be read.
   */
  private async getComparisonViewModel(panel: vscode.WebviewPanel): Promise<ComparisonViewModel | undefined> {
    const comparison = this.comparisonByPanel.get(panel);
    if (!comparison) {
      return undefined;
    }

    const { uri, mode, orientation } = comparison;
    try {
      const fileVersionInfo = await getFileVersionInfo(uri.fsPath);
      return {
        source: await getWebviewImageSource(panel.webview, uri.fsPath, fileVersionInfo),
        label: path.basename(uri.fsPath),
        sizeText: formatBytes(fileVersionInfo.sizeBytes),
        ...(mode ? { mode } : {}),
        ...(orientation ? { orientation } : {})
      };
    } catch {
      this.comparisonByPanel.delete(panel);
      return undefined;
    }
  }

  /**
   * Sends the comparison image to the target webview panel.
   * @param panel Target image inspector panel.
   * @param comparisonImageUri Comparison image URI.
   * @param viewMode Comparison mode to activate, the current one by default.
   */
  private async setComparisonImageForPanel(
    panel: vscode.WebviewPanel,
    comparisonImageUri: vscode.Uri,
    viewMode?: CompareViewMode
  ): Promise<void> {
    const previous = this.comparisonByPanel.get(panel);
    this.comparisonByPanel.set(panel, {
      uri: comparisonImageUri,
      mode: viewMode ?? previous?.mode,
      orientation: previous?.orientation
    });

    const comparison = await this.getComparisonViewModel(panel);
    if (comparison) {
      await panel.webview.postMessage({ type: 'set-compare-image', ...comparison });
    } else {
      void vscode.window.showErrorMessage(`Unable to read ${path.basename(comparisonImageUri.fsPath)}.`);
    }
  }

  /**
   * Displays the comparison image as the main one, and the other way around.
   *
   * @param panel Target image inspector panel.
   * @param currentImageUri URI of the currently displayed image.
   */
  private async swapComparedImages(panel: vscode.WebviewPanel, currentImageUri: vscode.Uri): Promise<void> {
    const comparison = this.comparisonByPanel.get(panel);
    if (!comparison || this.openPanels.get(panel) !== currentImageUri) {
      return;
    }

    const nextImageUri = comparison.uri;
    comparison.uri = currentImageUri;
    this.openPanels.set(panel, nextImageUri);
    this.followImageFolder(panel, nextImageUri);
    try {
      await this.renderPanelContent(panel, nextImageUri);
      panel.title = path.basename(nextImageUri.fsPath);
    } catch (error) {
      comparison.uri = nextImageUri;
      this.openPanels.set(panel, currentImageUri);
      this.followImageFolder(panel, currentImageUri);
      void vscode.window.showErrorMessage(getImageLoadErrorMessage(nextImageUri.fsPath, error));
    }
  }

  /**
   * Prompts the user for a comparison image and sends it to the target webview.
   * @param panel Target image inspector panel.
   * @param currentImageUri URI of the currently displayed image.
   * @param viewMode Comparison mode to activate, the current one by default.
   */
  private async promptComparisonImageForPanel(
    panel: vscode.WebviewPanel,
    currentImageUri: vscode.Uri,
    viewMode?: CompareViewMode
  ): Promise<void> {
    const selectedUris = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      defaultUri: vscode.Uri.file(path.dirname(currentImageUri.fsPath)),
      openLabel: 'Select comparison image',
      filters: {
        Images: SUPPORTED_IMAGE_FILTER_EXTENSIONS
      }
    });

    const comparisonImageUri = selectedUris?.[0];
    if (!comparisonImageUri) {
      return;
    }

    await this.setComparisonImageForPanel(panel, comparisonImageUri, viewMode);
  }
}
