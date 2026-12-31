/**
 * Resolution of the image or folder targeted by a command.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { isSupportedImage, SUPPORTED_IMAGE_FILTER_EXTENSIONS } from './imageFiles';

/**
 * Resolves a target image URI from command input, current editor, or picker.
 * @param resource Optional URI provided by command invocation.
 * @returns Resolved image URI or undefined when selection is canceled.
 */
export async function resolveImageUri(resource?: vscode.Uri): Promise<vscode.Uri | undefined> {
  if (resource && isSupportedImage(resource.fsPath)) {
    return resource;
  }

  const editorUri = vscode.window.activeTextEditor?.document.uri;
  if (editorUri && editorUri.scheme === 'file' && isSupportedImage(editorUri.fsPath)) {
    return editorUri;
  }

  const selected = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: 'Analyze image',
    filters: {
      Images: SUPPORTED_IMAGE_FILTER_EXTENSIONS
    }
  });

  return selected?.[0];
}

/**
 * Resolves a folder URI from command input, current editor, or picker.
 * @param resource Optional value provided by command invocation.
 * @param resources Optional list of selected values from explorer context.
 * @returns Resolved folder URI or undefined when selection is canceled.
 */
export async function resolveFolderUri(resource?: unknown, resources?: unknown): Promise<vscode.Uri | undefined> {
  const explicitCandidates = collectUriCandidates(resources, resource);
  const selectionCandidate = await findFirstDirectoryUri(explicitCandidates);
  if (selectionCandidate) {
    return selectionCandidate;
  }

  const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
  if (workspaceFolders.length === 1) {
    const soleWorkspaceUri = workspaceFolders[0]?.uri;
    if (soleWorkspaceUri && await isDirectoryUri(soleWorkspaceUri)) {
      return soleWorkspaceUri;
    }
  }

  if (workspaceFolders.length > 1) {
    const workspaceItems = workspaceFolders.map((workspaceFolder) => ({
      label: workspaceFolder.name,
      description: workspaceFolder.uri.fsPath,
      uri: workspaceFolder.uri
    }));

    const selectedWorkspace = await vscode.window.showQuickPick(workspaceItems, {
      placeHolder: 'Select the workspace folder to open in gallery'
    });

    if (selectedWorkspace?.uri && await isDirectoryUri(selectedWorkspace.uri)) {
      return selectedWorkspace.uri;
    }
  }

  const editorUri = vscode.window.activeTextEditor?.document.uri;
  if (workspaceFolders.length === 0 && editorUri?.scheme === 'file') {
    const editorDirectoryUri = vscode.Uri.file(path.dirname(editorUri.fsPath));
    if (await isDirectoryUri(editorDirectoryUri)) {
      return editorDirectoryUri;
    }
  }

  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: 'Open image gallery'
  });

  const selectedFolderUri = selected?.[0];
  if (selectedFolderUri && await isDirectoryUri(selectedFolderUri)) {
    return selectedFolderUri;
  }

  return undefined;
}

/**
 * Finds the first directory URI from an optional list of URIs.
 * @param uris Candidate URIs.
 * @returns First URI that points to an existing directory.
 */
async function findFirstDirectoryUri(uris?: vscode.Uri[]): Promise<vscode.Uri | undefined> {
  if (!uris || uris.length === 0) {
    return undefined;
  }

  for (const uri of uris) {
    if (await isDirectoryUri(uri)) {
      return uri;
    }
  }

  return undefined;
}

/**
 * Collects URI candidates from unknown command arguments.
 * @param resources Value that may contain multiple selected entries.
 * @param resource Value that may contain a single selected entry.
 * @returns Normalized URI candidates.
 */
function collectUriCandidates(resources: unknown, resource: unknown): vscode.Uri[] {
  const result: vscode.Uri[] = [];

  if (Array.isArray(resources)) {
    for (const entry of resources) {
      const candidate = tryParseUriCandidate(entry);
      if (candidate) {
        result.push(candidate);
      }
    }
  }

  const singleCandidate = tryParseUriCandidate(resource);
  if (singleCandidate) {
    result.push(singleCandidate);
  }

  return result;
}

/**
 * Tries to parse an unknown command argument into a URI.
 * @param value Potential URI-like value.
 * @returns Parsed URI when successful.
 */
function tryParseUriCandidate(value: unknown): vscode.Uri | undefined {
  if (!value) {
    return undefined;
  }

  if (value instanceof vscode.Uri) {
    return value;
  }

  if (typeof value === 'string') {
    return vscode.Uri.file(value);
  }

  if (typeof value !== 'object') {
    return undefined;
  }

  if ('uri' in value) {
    const nestedUri = (value as { uri?: unknown }).uri;
    return tryParseUriCandidate(nestedUri);
  }

  if ('scheme' in value && 'path' in value) {
    try {
      return vscode.Uri.from(value as {
        scheme: string;
        authority?: string;
        path?: string;
        query?: string;
        fragment?: string;
      });
    } catch {
      return undefined;
    }
  }

  return undefined;
}

/**
 * Checks whether a URI points to an existing directory.
 * @param uri URI to validate.
 * @returns True when URI targets an existing directory.
 */
async function isDirectoryUri(uri: vscode.Uri): Promise<boolean> {
  if (uri.scheme !== 'file') {
    return false;
  }

  try {
    const stats = await fs.stat(uri.fsPath);
    return stats.isDirectory();
  } catch {
    return false;
  }
}
