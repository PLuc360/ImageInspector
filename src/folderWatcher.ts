/**
 * Detection of image files added, modified or removed outside the extension.
 */
import * as vscode from 'vscode';
import { isSupportedImage } from './imageFiles';

/**
 * Watches the images directly inside a folder.
 *
 * @param folderPath Absolute folder path, inside or outside the workspace.
 * @param delayMs Quiet time to wait for before reporting changes.
 * @param onChange Called after each burst of changes, with the paths of the reported images.
 * @returns Disposable stopping the watcher.
 */
export function watchFolderImages(
  folderPath: string,
  delayMs: number,
  onChange: (filePaths: string[]) => void
): vscode.Disposable {
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(folderPath), '*')
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changedPaths = new Set<string>();

  /**
   * Restarts the delay before reporting changes.
   *
   * @param fileUri File reported by the watcher.
   */
  const scheduleChange = (fileUri: vscode.Uri): void => {
    if (isSupportedImage(fileUri.fsPath)) {
      changedPaths.add(fileUri.fsPath);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const filePaths = Array.from(changedPaths);
        changedPaths.clear();
        onChange(filePaths);
      }, delayMs);
    }
  };
  watcher.onDidCreate(scheduleChange);
  watcher.onDidChange(scheduleChange);
  watcher.onDidDelete(scheduleChange);

  return {
    dispose: () => {
      clearTimeout(timer);
      watcher.dispose();
    }
  };
}
