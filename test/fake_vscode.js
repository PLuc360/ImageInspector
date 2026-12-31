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
  const panel = {
    active: true,
    posted: [],
    receive: undefined,
    onDidDispose: () => disposable,
    onDidChangeViewState: () => disposable,
    reveal() {},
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
    commands: {}, provider: undefined, galleryPanel: undefined, settings: {}, deletions: [], trashAvailable: true, warningAnswer: undefined
  };
  const vscode = {
    Uri,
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
      createWebviewPanel: () => (state.galleryPanel = createPanel()),
      showWarningMessage: async () => state.warningAnswer,
      showErrorMessage: async () => undefined,
      showInformationMessage: async () => undefined
    },
    commands: {
      registerCommand: (name, callback) => {
        state.commands[name] = callback;
        return disposable;
      }
    },
    workspace: {
      getConfiguration: () => ({ get: (key, fallback) => state.settings[key] ?? fallback }),
      onDidChangeConfiguration: () => disposable,
      fs: {
        createDirectory: async (uri) => fs.mkdirSync(uri.fsPath, { recursive: true }),
        delete: async (uri, { useTrash }) => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          state.deletions.push({ name: path.basename(uri.fsPath), useTrash });
          if (useTrash && !state.trashAvailable) {
            throw new Error('Trash unavailable');
          }
          fs.unlinkSync(uri.fsPath);
        }
      }
    }
  };

  const originalLoad = Module._load;
  Module._load = (request, ...rest) => (request === 'vscode' ? vscode : originalLoad(request, ...rest));
  require(path.join(ROOT, 'out', 'extension.js')).activate({
    subscriptions: [], extensionUri: Uri.file(ROOT), globalStorageUri: Uri.file(storageDirectory)
  });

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
