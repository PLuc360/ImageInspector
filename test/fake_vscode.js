/**
 * Minimal in-memory VS Code API, sufficient to run the compiled extension host code in Node.js.
 */
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const disposable = { dispose() {} };

/** Fake file URI. */
class Uri {
  /** @param {string} fsPath Absolute file path. */
  constructor(fsPath) {
    this.fsPath = fsPath;
    this.scheme = 'file';
  }

  /** @returns {string} URI string. */
  toString() {
    return pathToFileURL(this.fsPath).href;
  }

  /** @param {string} fsPath Absolute path. @returns {Uri} File URI. */
  static file(fsPath) {
    return new Uri(fsPath);
  }

  /** @param {Uri} base Base URI. @param {...string} parts Path parts. @returns {Uri} Joined URI. */
  static joinPath(base, ...parts) {
    return new Uri(path.join(base.fsPath, ...parts));
  }
}

/**
 * Creates a fake webview panel recording its messages.
 *
 * @returns {object} Fake panel, with `posted` messages and a `receive` function.
 */
function createPanel() {
  const closeListeners = [];
  const panel = {
    active: true,
    posted: [],
    receive: undefined,
    onDidDispose: (listener) => {
      closeListeners.push(listener);
      return disposable;
    },
    close: () => closeListeners.forEach((listener) => listener()),
    onDidChangeViewState: () => disposable,
    reveal() {},
    dispose: () => {
      panel.disposed = true;
      panel.close();
    },
    webview: {
      cspSource: 'file:',
      asWebviewUri: (uri) => uri,
      postMessage: async (message) => panel.posted.push(message),
      onDidReceiveMessage: (listener) => {
        panel.receive = listener;
        return disposable;
      }
    }
  };
  return panel;
}

/**
 * Activates the compiled extension against the fake API.
 *
 * @param {string} storageDirectory Folder used as VS Code global storage.
 * @returns {object} Mutable test state and helpers.
 */
function activateExtension(storageDirectory) {
  const state = {
    commands: {}, provider: undefined, galleryPanel: undefined, settings: {}, deletions: [], trashAvailable: true, warningAnswer: undefined,
    fileWatchers: new Set(), openedPanels: [], clipboard: '', newName: undefined, pickedPath: undefined, warnings: []
  };
  const vscode = {
    Uri,
    RelativePattern: class RelativePattern {
      /** @param {Uri} baseUri Watched folder. @param {string} pattern Glob pattern. */
      constructor(baseUri, pattern) {
        this.baseUri = baseUri;
        this.pattern = pattern;
      }
    },
    FileSystemError: class FileSystemError extends Error {},
    ViewColumn: { One: 1 },
    ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
    ConfigurationTarget: { Global: 1 },
    window: {
      activeColorTheme: { kind: 2 },
      registerCustomEditorProvider: (_viewType, provider) => {
        state.provider = provider;
        return disposable;
      },
      registerWebviewPanelSerializer: () => disposable,
      onDidChangeActiveColorTheme: () => disposable,
      createWebviewPanel: (_viewType, _title, _column, options) => {
        state.galleryPanel = createPanel();
        state.galleryPanel.webview.options = options;
        return state.galleryPanel;
      },
      showWarningMessage: async (message, options) => {
        state.warnings.push([message, options?.detail]);
        return state.warningAnswer;
      },
      showErrorMessage: async () => undefined,
      showInformationMessage: async () => undefined,
      setStatusBarMessage: () => disposable,
      showOpenDialog: async () => (state.pickedPath ? [Uri.file(state.pickedPath)] : undefined),
      showInputBox: async ({ validateInput }) => (await validateInput(state.newName) ? undefined : state.newName)
    },
    env: {
      clipboard: {
        writeText: async (text) => {
          state.clipboard = text;
        }
      }
    },
    commands: {
      executeCommand: async (name, uri, _viewType, viewColumn) => {
        if (name === 'vscode.openWith') {
          // Like VS Code, a file already open keeps its tab.
          const openPanel = state.openedPanels.find((panel) => panel.documentPath === uri.fsPath && !panel.disposed);
          const panel = openPanel ?? await state.openImage(uri.fsPath);
          Object.assign(panel, { documentPath: uri.fsPath, viewColumn });
          state.openedPanels.push(panel);
        }
      },
      registerCommand: (name, callback) => {
        state.commands[name] = callback;
        return disposable;
      }
    },
    workspace: {
      getConfiguration: () => ({ get: (key, fallback) => state.settings[key] ?? fallback }),
      onDidChangeConfiguration: () => disposable,
      createFileSystemWatcher: ({ baseUri, pattern }) => {
        const listeners = [];
        const listen = (listener) => listeners.push(listener);
        const watcher = {
          folderPath: baseUri.fsPath,
          isRecursive: pattern.startsWith('**'),
          emit: (uri) => listeners.forEach((listener) => listener(uri)),
          onDidCreate: listen,
          onDidChange: () => disposable,
          onDidDelete: () => disposable,
          dispose: () => state.fileWatchers.delete(watcher)
        };
        state.fileWatchers.add(watcher);
        return watcher;
      },
      fs: {
        rename: async (from, to) => fs.renameSync(from.fsPath, to.fsPath),
        createDirectory: async (uri) => fs.mkdirSync(uri.fsPath, { recursive: true }),
        delete: async (uri, { useTrash }) => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          await state.beforeDelete?.();
          state.deletions.push({ name: path.basename(uri.fsPath), useTrash });
          if (useTrash && !state.trashAvailable) {
            throw new Error('Trash unavailable');
          }
          fs.unlinkSync(uri.fsPath);
        }
      }
    }
  };

  const globalState = new Map();
  const originalLoad = Module._load;
  Module._load = (request, ...rest) => (request === 'vscode' ? vscode : originalLoad(request, ...rest));
  require(path.join(ROOT, 'out', 'extension.js')).activate({
    subscriptions: [],
    extensionUri: Uri.file(ROOT),
    globalStorageUri: Uri.file(storageDirectory),
    globalState: { get: (key, fallback) => globalState.get(key) ?? fallback, update: async (key, value) => globalState.set(key, value) }
  });

  state.reportFileChange = (filePath) => {
    for (const watcher of state.fileWatchers) {
      if (watcher.folderPath === path.dirname(filePath)
        || (watcher.isRecursive && filePath.startsWith(watcher.folderPath + path.sep))) {
        watcher.emit(Uri.file(filePath));
      }
    }
  };
  state.openGallery = async (folderPath) => {
    await state.commands['imageInspector.openFolderGallery'](Uri.file(folderPath));
    return state.galleryPanel;
  };
  state.openImage = async (filePath) => {
    const panel = createPanel();
    await state.provider.resolveCustomEditor({ uri: Uri.file(filePath) }, panel, {});
    return panel;
  };
  return state;
}

/**
 * Polls a condition until it holds.
 *
 * @param {() => unknown} condition Condition to check.
 */
async function waitFor(condition) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for a condition.');
}

module.exports = { ROOT, activateExtension, waitFor };
