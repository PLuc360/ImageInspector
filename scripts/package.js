/**
 * Builds platform-specific VSIX packages.
 *
 * sharp relies on native binaries, so each package is staged in a temporary folder where only the
 * binaries of its target platform are installed. The project's own node_modules is left untouched.
 *
 * Usage: npm run package [-- <target>... | all]
 */
const { execFileSync, execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const VSCE_PACKAGE = '@vscode/vsce@4';
const STAGED_ENTRIES = [
  'package.json', 'package-lock.json', '.vscodeignore', 'README.md', 'CHANGELOG.md', 'LICENSE', 'assets', 'media', 'out'
];

/** VS Code targets, with the npm flags and binary package they need. */
const TARGETS = {
  'win32-x64': { npmFlags: '--os=win32 --cpu=x64', binary: 'sharp-win32-x64' },
  'win32-arm64': { npmFlags: '--os=win32 --cpu=arm64', binary: 'sharp-win32-arm64' },
  'darwin-x64': { npmFlags: '--os=darwin --cpu=x64', binary: 'sharp-darwin-x64' },
  'darwin-arm64': { npmFlags: '--os=darwin --cpu=arm64', binary: 'sharp-darwin-arm64' },
  'linux-x64': { npmFlags: '--os=linux --cpu=x64 --libc=glibc', binary: 'sharp-linux-x64' },
  'linux-arm64': { npmFlags: '--os=linux --cpu=arm64 --libc=glibc', binary: 'sharp-linux-arm64' }
};

/**
 * Resolves the requested targets, defaulting to the current platform.
 *
 * @param {string[]} args Command-line arguments.
 * @returns {string[]} Validated target names.
 */
function resolveTargets(args) {
  if (args.includes('all')) {
    return Object.keys(TARGETS);
  }

  const targets = args.length > 0 ? args : [`${process.platform}-${process.arch}`];
  const unknownTarget = targets.find((target) => !Object.hasOwn(TARGETS, target));
  if (unknownTarget) {
    throw new Error(`Unknown target "${unknownTarget}". Expected: all, ${Object.keys(TARGETS).join(', ')}`);
  }

  return targets;
}

/**
 * Stages and packages the extension for one target.
 *
 * @param {string} target VS Code target name.
 */
function packageTarget(target) {
  const { npmFlags, binary } = TARGETS[target];
  const stageDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'image-inspector-package-'));

  try {
    for (const entry of STAGED_ENTRIES) {
      fs.cpSync(path.join(ROOT, entry), path.join(stageDirectory, entry), { recursive: true });
    }

    const run = (command) => execSync(command, { cwd: stageDirectory, stdio: 'inherit' });
    run(`npm ci --omit=dev --ignore-scripts --no-audit --no-fund ${npmFlags}`);

    const modulesDirectory = path.join(stageDirectory, 'node_modules');
    if (!fs.existsSync(path.join(modulesDirectory, '@img', binary))) {
      throw new Error(`Missing native package @img/${binary} for ${target}.`);
    }

    // npm also installs the WebAssembly fallback, which is useless next to a native binary.
    for (const unusedPackage of ['@img/sharp-wasm32', '@emnapi', 'tslib']) {
      fs.rmSync(path.join(modulesDirectory, unusedPackage), { recursive: true, force: true });
    }

    // Sources are already compiled and are not part of the staged files.
    const manifestPath = path.join(stageDirectory, 'package.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    delete manifest.scripts;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

    const outputName = `${manifest.name}-${target}-${manifest.version}.vsix`;
    run(`npx --yes ${VSCE_PACKAGE} package --target ${target} --out ${outputName}`);
    fs.copyFileSync(path.join(stageDirectory, outputName), path.join(ROOT, outputName));
    console.log(`Created ${outputName}`);
  } finally {
    fs.rmSync(stageDirectory, { recursive: true, force: true });
  }
}

const targets = resolveTargets(process.argv.slice(2));
fs.rmSync(path.join(ROOT, 'out'), { recursive: true, force: true });
execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', ROOT], { stdio: 'inherit' });
targets.forEach(packageTarget);
