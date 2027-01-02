/**
 * Detection of image files added, modified or removed outside the extension.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { isIgnoredFolder, isSupportedImage } from './imageFiles';

export interface FolderWatchOptions {
  /** Quiet time to wait for before reporting changes. */
  delayMs: number;
  /** Whether the images of the subfolders are watched as well. */
  includeSubfolders: boolean;
  /** @returns Whether a removed folder held displayed images. */
  hasImagesIn(folderPath: string): boolean;
}

/**
 * Watches the images of a folder.
 *
 * @param folderPath Absolute folder path, inside or outside the workspace.
 * @param options Watched content.
 * @param onChange Called after each burst of changes, with the paths of the reported images and subfolders.
 * @returns Disposable stopping the watcher.
 */
export function watchFolderImages(
  folderPath: string,
  { delayMs, includeSubfolders, hasImagesIn }: FolderWatchOptions,
  onChange: (changedPaths: string[]) => void
): vscode.Disposable {
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(folderPath), includeSubfolders ? '**/*' : '*')
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changedPaths = new Set<string>();

  let isDisposed = false;

  /**
   * Restarts the delay before reporting changes.
   *
   * @param changedPath Changed image or folder.
   */
  const scheduleChange = (changedPath: string): void => {
    if (isDisposed) {
      return;
    }

    changedPaths.add(changedPath);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const paths = Array.from(changedPaths);
      changedPaths.clear();
      onChange(paths);
    }, delayMs);
  };

  /**
   * Handles a change, ignoring the files that are not displayed.
   *
   * @param changedPath Path reported by the watcher.
   * @param isChangedFolder Tells whether another path is a folder to report: its content may not be reported.
   */
  const handleChange = async (
    changedPath: string,
    isChangedFolder?: (folderPath: string) => boolean | Promise<boolean>
  ): Promise<void> => {
    const parentFolders = path.relative(folderPath, path.dirname(changedPath)).split(path.sep);
    if (parentFolders.some(isIgnoredFolder)) {
      return;
    }

    if (isSupportedImage(changedPath) || (includeSubfolders && await isChangedFolder?.(changedPath))) {
      scheduleChange(changedPath);
    }
  };
  watcher.onDidCreate(({ fsPath }) => handleChange(
    fsPath,
    (createdPath) => fs.stat(createdPath).then((stats) => stats.isDirectory(), () => false)
  ));
  watcher.onDidChange(({ fsPath }) => handleChange(fsPath));
  watcher.onDidDelete(({ fsPath }) => handleChange(fsPath, hasImagesIn));

  return {
    dispose: () => {
      isDisposed = true;
      clearTimeout(timer);
      watcher.dispose();
    }
  };
}
