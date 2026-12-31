/**
 * Extension entry point: registers commands, editors and panels.
 */
import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { openThemeAccentColorPicker } from './accentColorPicker';
import { ImageFolderGalleryPanel } from './folderGalleryPanel';
import { initializePersistentGalleryCache } from './galleryCache';
import { ImageDetailsCustomEditorProvider } from './imageDetailsEditor';
import { resolveFolderUri, resolveImageUri } from './resourceResolution';

/**
 * Activates the extension and registers commands and providers.
 * @param context Extension context.
 */
export function activate(context: vscode.ExtensionContext): void {
  void initializePersistentGalleryCache(context);

  const provider = new ImageDetailsCustomEditorProvider(context);

  const providerDisposable = vscode.window.registerCustomEditorProvider(
    ImageDetailsCustomEditorProvider.viewType,
    provider,
    {
      webviewOptions: {
        retainContextWhenHidden: true
      }
    }
  );

  const zoomInDisposable = vscode.commands.registerCommand('imageInspector.zoomIn', async () => {
    await provider.sendZoomMessage({ type: 'zoom-in' });
  });

  const zoomOutDisposable = vscode.commands.registerCommand('imageInspector.zoomOut', async () => {
    await provider.sendZoomMessage({ type: 'zoom-out' });
  });

  const zoomResetDisposable = vscode.commands.registerCommand('imageInspector.zoomReset', async () => {
    await provider.sendZoomMessage({ type: 'zoom-reset' });
  });

  const zoomFitDisposable = vscode.commands.registerCommand('imageInspector.zoomFit', async () => {
    await provider.sendZoomMessage({ type: 'zoom-fit' });
  });

  const selectComparisonImageDisposable = vscode.commands.registerCommand(
    'imageInspector.selectComparisonImage',
    async () => {
      await provider.promptComparisonImageForActivePanel();
    }
  );

  const showImageDetailsDisposable = vscode.commands.registerCommand(
    'imageInspector.showImageDetails',
    async (resource?: vscode.Uri) => {
      const imageUri = await resolveImageUri(resource);
      if (!imageUri) {
        return;
      }

      await vscode.commands.executeCommand(
        'vscode.openWith',
        imageUri,
        ImageDetailsCustomEditorProvider.viewType
      );
    }
  );

  const configurationChangeDisposable = vscode.workspace.onDidChangeConfiguration((event) => {
    if (!event.affectsConfiguration('imageInspector')) {
      return;
    }

    provider.refreshActivePanelFromConfiguration();
    ImageFolderGalleryPanel.refreshActivePanelsFromConfiguration();
  });

  const activeColorThemeChangeDisposable = vscode.window.onDidChangeActiveColorTheme(() => {
    provider.refreshActivePanelFromConfiguration();
  });

  const openFolderGalleryDisposable = vscode.commands.registerCommand(
    'imageInspector.openFolderGallery',
    async (resource?: unknown, resources?: unknown) => {
      const folderUri = await resolveFolderUri(resource, resources);
      if (!folderUri) {
        void vscode.window.showInformationMessage('Select a folder in the explorer to open its gallery.');
        return;
      }

      await ImageFolderGalleryPanel.open(folderUri, context, provider);
    }
  );

  const galleryPanelSerializerDisposable = vscode.window.registerWebviewPanelSerializer(
    ImageFolderGalleryPanel.viewType,
    {
      /**
       * Restores a folder gallery panel after VS Code restarts.
       *
       * @param restoredPanel Panel recreated by VS Code.
       * @param state State saved by the gallery webview.
       */
      async deserializeWebviewPanel(restoredPanel: vscode.WebviewPanel, state: unknown): Promise<void> {
        const folderPath = state && typeof state === 'object' && 'folderPath' in state
          ? (state as { folderPath?: unknown }).folderPath
          : undefined;

        if (typeof folderPath !== 'string' || folderPath.length === 0) {
          restoredPanel.dispose();
          return;
        }

        try {
          const stats = await fs.stat(folderPath);
          if (!stats.isDirectory()) {
            restoredPanel.dispose();
            return;
          }
        } catch {
          restoredPanel.dispose();
          return;
        }

        await ImageFolderGalleryPanel.open(vscode.Uri.file(folderPath), context, provider, restoredPanel);
      }
    }
  );

  const deleteSelectedGalleryImagesDisposable = vscode.commands.registerCommand(
    'imageInspector.deleteSelectedGalleryImages',
    async () => {
      await ImageFolderGalleryPanel.requestDeleteSelectedInActivePanel();
    }
  );

  const pickThemeAccentColorDisposable = vscode.commands.registerCommand(
    'imageInspector.pickThemeAccentColor',
    () => {
      openThemeAccentColorPicker(context);
    }
  );

  context.subscriptions.push(
    providerDisposable,
    showImageDetailsDisposable,
    zoomInDisposable,
    zoomOutDisposable,
    zoomResetDisposable,
    zoomFitDisposable,
    selectComparisonImageDisposable,
    configurationChangeDisposable,
    activeColorThemeChangeDisposable,
    openFolderGalleryDisposable,
    galleryPanelSerializerDisposable,
    deleteSelectedGalleryImagesDisposable,
    pickThemeAccentColorDisposable
  );
}

/**
 * Deactivates the extension.
 */
export function deactivate(): void {
  return;
}
