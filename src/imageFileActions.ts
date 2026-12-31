/**
 * File actions shared by the gallery and Image Details: delete, rename, reveal and copy paths.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { processWithConcurrencyLimit } from './concurrency';

/**
 * Moves image files to the trash, offering a permanent deletion when the trash is unavailable.
 *
 * @param filePaths Absolute image file paths.
 * @returns Files that still exist.
 */
export async function deleteImageFiles(filePaths: readonly string[]): Promise<string[]> {
  const failedPaths = await tryDeleteFiles(filePaths, true);
  if (failedPaths.length === 0) {
    return [];
  }

  const deleteLabel = 'Delete Permanently';
  const target = failedPaths.length === 1
    ? `"${path.basename(failedPaths[0])}"`
    : `${String(failedPaths.length)} images`;
  const choice = await vscode.window.showWarningMessage(
    `Unable to move ${target} to the trash. Delete permanently instead?`,
    { modal: true, detail: 'This action cannot be undone.' },
    deleteLabel
  );
  if (choice !== deleteLabel) {
    return failedPaths;
  }

  const remainingPaths = await tryDeleteFiles(failedPaths, false);
  if (remainingPaths.length > 0) {
    void vscode.window.showErrorMessage(
      `Unable to delete: ${remainingPaths.map((filePath) => path.basename(filePath)).join(', ')}`
    );
  }

  return remainingPaths;
}

/**
 * Deletes files, ignoring those that no longer exist.
 *
 * @param filePaths Absolute file paths.
 * @param useTrash Whether files go to the system trash instead of being erased.
 * @returns Files that could not be deleted.
 */
async function tryDeleteFiles(filePaths: readonly string[], useTrash: boolean): Promise<string[]> {
  const failedPaths: string[] = [];
  await processWithConcurrencyLimit(filePaths, 4, async (filePath) => {
    try {
      await vscode.workspace.fs.delete(vscode.Uri.file(filePath), { useTrash });
    } catch (error) {
      if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
        return;
      }

      console.error('[ImageInspector] Failed to delete image file', filePath, error);
      failedPaths.push(filePath);
    }
  });

  return failedPaths;
}

/**
 * Checks a new image file name.
 *
 * @param filePath Current absolute file path.
 * @param newName New file name.
 * @returns Error displayed to the user, or undefined when the name can be used.
 */
export async function getRenameError(filePath: string, newName: string): Promise<string | undefined> {
  const name = newName.trim();
  const extension = path.extname(filePath);
  const forbiddenCharacters = process.platform === 'win32' ? /[\\/:*?"<>|\u0000-\u001f]/ : /[\\/\u0000]/;
  if (forbiddenCharacters.test(name)) {
    return 'The name contains characters that are not allowed.';
  }

  if (path.extname(name).toLowerCase() !== extension.toLowerCase()) {
    return `Keep the "${extension}" extension: renaming does not convert the image.`;
  }

  const newPath = path.join(path.dirname(filePath), name);
  if (newPath.toLowerCase() === filePath.toLowerCase()) {
    return undefined;
  }

  return fs.stat(newPath).then(() => `"${name}" already exists in this folder.`, () => undefined);
}

/**
 * Asks for a new image file name.
 *
 * @param filePath Current absolute file path.
 * @returns New absolute file path, or undefined when canceled or unchanged.
 */
export async function promptImageRename(filePath: string): Promise<string | undefined> {
  const currentName = path.basename(filePath);
  const newName = await vscode.window.showInputBox({
    title: 'Rename image',
    value: currentName,
    valueSelection: [0, currentName.length - path.extname(currentName).length],
    validateInput: (value) => getRenameError(filePath, value)
  });
  const name = newName?.trim();
  return name && name !== currentName ? path.join(path.dirname(filePath), name) : undefined;
}

/**
 * Handles the context menu messages that do not modify files.
 *
 * @param message Webview message.
 * @param filePaths Targeted images, already checked against the images displayed by the webview.
 */
export async function handleImageMenuMessage(
  message: { type: string; error?: unknown },
  filePaths: readonly string[]
): Promise<void> {
  if (message.type === 'copy-image-result') {
    if (typeof message.error === 'string') {
      void vscode.window.showErrorMessage(`Unable to copy the image. ${message.error}`);
    } else {
      vscode.window.setStatusBarMessage('Image copied to the clipboard.', 3000);
    }
    return;
  }

  if (filePaths.length === 0) {
    return;
  }

  if (message.type === 'copy-image-paths') {
    await vscode.env.clipboard.writeText(filePaths.join('\n'));
  } else if (message.type === 'reveal-image') {
    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(filePaths[0]));
  }
}
