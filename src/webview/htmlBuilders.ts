/**
 * HTML builders for Image Inspector webviews (details, gallery, and duplicates).
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ExifSummary } from '../exif';

/** Image Details scripts, in loading order: they share their top-level declarations. */
const IMAGE_DETAILS_SCRIPTS = [
  'state',
  'controls',
  'galleryNavigation',
  'transforms',
  'settings',
  'crop',
  'cropRatio',
  'comparison',
  'compareDifferences',
  'pipette',
  'icoVariants',
  'overviewMap',
  'zoom',
  'infoOverlay',
  'toolbarEvents',
  'previewPointer',
  'main'
];

/** Trash icon of the gallery and duplicate panels. */
const SIDE_BY_SIDE_ICON = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle"><rect x="2.5" y="4" width="6.5" height="11" rx="1.4" stroke="currentColor" stroke-width="1.4"/><rect x="11" y="4" width="6.5" height="11" rx="1.4" stroke="currentColor" stroke-width="1.4"/><path d="M10 5.2v8.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="1.8 1.8"/><path d="M9.2 2.7l.65 1.35 1.5.18-1.1 1.02.3 1.47-1.35-.72-1.35.72.3-1.47-1.1-1.02 1.5-.18.65-1.35z" fill="currentColor"/></svg>';
const TRASH_ICON = '<svg width="14" height="14" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M7 3.5h6l.55 1.5H17a.75.75 0 0 1 0 1.5h-.7l-.62 8.03A2 2 0 0 1 13.69 16H6.31a2 2 0 0 1-1.99-1.47L3.7 6.5H3a.75.75 0 0 1 0-1.5h3.45L7 3.5zM8 3.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 8v4.5M12 8v4.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

/**
 * Generates a CSP nonce for webview scripts.
 *
 * @returns Random nonce string suitable for inline script authorization.
 */
function createWebviewNonce(): string {
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

/**
 * Resolves the files of the image context menu.
 *
 * @param webview Target webview instance.
 * @param mediaRootUri Media folder URI.
 * @returns Webview URIs of the script and its stylesheet.
 */
function getContextMenuUris(webview: vscode.Webview, mediaRootUri: vscode.Uri): { script: string; style: string } {
  return {
    script: webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'contextMenu.js')).toString(),
    style: webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'contextMenu.css')).toString()
  };
}

/**
 * Represents the metadata displayed in the custom image editor.
 */
export interface ImageDetailsViewModel {
  fileName: string;
  absolutePath: string;
  sizeBytes: number;
  sizeText: string;
  width: number;
  height: number;
  megapixels: string;
  format: string;
  space: string;
  channels: number;
  hasAlpha: boolean;
  density?: number;
  exif?: ExifSummary;
}

/** Layout of two compared images. */
export type CompareViewMode = 'split' | 'side-by-side' | 'difference';

/**
 * Represents the image compared to the displayed one.
 */
export interface ComparisonViewModel {
  source: string;
  label: string;
  sizeText: string;
  /** The page keeps its current mode when it is not given. */
  mode?: CompareViewMode;
  orientation?: 'vertical' | 'horizontal';
}

/**
 * Represents one selectable ICO variant displayed in the gallery.
 */
export interface IcoVariantViewModel {
  id: string;
  label: string;
  width: number;
  height: number;
  imageSource: string;
}

/**
 * Builds the custom editor HTML combining image preview and metadata.
 *
 * @param webview Target webview instance.
 * @param imageSource Image URI to render.
 * @param details Extracted image details.
 * @param extensionUri Extension root URI.
 * @param options Options for rendering (e.g. toolbar position).
 * @returns Complete HTML payload for the custom editor.
 */
export function buildCustomEditorWebview(
  webview: vscode.Webview,
  imageSource: string,
  details: ImageDetailsViewModel,
  extensionUri: vscode.Uri,
  options?: {
    toolbarPosition?: string;
    themeAccentRgb?: string;
    previewBackgroundRgb?: string;
    saveEditsToOriginalFile?: boolean;
    autoCropSensitivity?: number;
    canUndoPersistedEdit?: boolean;
    canRedoPersistedEdit?: boolean;
    icoVariants?: IcoVariantViewModel[];
    comparison?: ComparisonViewModel;
    galleryNavigation?: {
      enabled?: boolean;
      hasPrevious?: boolean;
      hasNext?: boolean;
      positionLabel?: string;
    };
    pipetteColorFormat?: string;
    pipetteLoupeDiameter?: number;
    pipetteLoupeVirtualResolution?: number;
    pipetteLoupeZoomAtMinImageZoom?: number;
    pipetteLoupeZoomAtMaxImageZoom?: number;
  }
): string {
  const toolbarPosition = options?.toolbarPosition || 'top';
  const themeAccentRgb = options?.themeAccentRgb ?? '0,200,110';
  const previewBackgroundRgb = options?.previewBackgroundRgb ?? '32,32,32';
  const saveEditsToOriginalFile = options?.saveEditsToOriginalFile ?? false;
  const autoCropSensitivity = Math.min(64, Math.max(0, Math.round(options?.autoCropSensitivity ?? 12)));
  const canUndoPersistedEdit = options?.canUndoPersistedEdit ?? false;
  const canRedoPersistedEdit = options?.canRedoPersistedEdit ?? false;
  const pipetteColorFormat = options?.pipetteColorFormat ?? 'hex';
  const loupeDiameter = options?.pipetteLoupeDiameter ?? 96;
  const loupeVirtualResolution = options?.pipetteLoupeVirtualResolution ?? 25;
  const loupeZoomAtMinImageZoom = options?.pipetteLoupeZoomAtMinImageZoom ?? 6;
  const loupeZoomAtMaxImageZoom = options?.pipetteLoupeZoomAtMaxImageZoom ?? 2;
  const galleryNavigationEnabled = options?.galleryNavigation?.enabled === true;
  const galleryHasPrevious = options?.galleryNavigation?.hasPrevious === true;
  const galleryHasNext = options?.galleryNavigation?.hasNext === true;
  const galleryNavigationPositionLabel = options?.galleryNavigation?.positionLabel?.trim() || '';
  const mediaRootUri = vscode.Uri.joinPath(extensionUri, 'media');
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'imageDetails.css'));
  const scriptUris = IMAGE_DETAILS_SCRIPTS.map((name) => (
    webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'imageDetails', `${name}.js`)).toString()
  ));
  const contextMenuUris = getContextMenuUris(webview, mediaRootUri);

  const rows = [
     ['Name', details.fileName],
     ['Type', details.format],
     ['Dimensions', details.width && details.height ? `${details.width} × ${details.height}` : 'N/A'],
     ['Megapixels', details.width && details.height ? `${details.megapixels} MP` : 'N/A'],
     ['Size', details.sizeBytes ? `${details.sizeText} (${details.sizeBytes} bytes)` : 'N/A'],
     ['Color space', details.space],
     ['Channels', String(details.channels)],
     ['Alpha channel', details.hasAlpha ? 'Yes' : 'No'],
     ['DPI', details.density ? String(details.density) : 'N/A']
  ];
  const { exif } = details;
  const exifRows: Array<[string, string | undefined]> = [
    ['Taken', exif?.dateTaken],
    ['Camera', exif?.camera],
    ['Lens', exif?.lens],
    ['Exposure', exif?.exposure]
  ];
  for (const [label, value] of exifRows) {
    if (value) {
      rows.push([label, value]);
    }
  }

  const tableRows = rows
    .map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join('');

  // Generate a secure nonce for inline scripts.
  const nonce = createWebviewNonce();
  const contentSecurityPolicy = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src ${webview.cspSource} 'nonce-${nonce}'`,
    'worker-src blob:'
  ].join('; ');

  // Extract the file extension with a leading dot (lowercase).
  const fileExtension = details.fileName.includes('.')
    ? details.fileName.slice(details.fileName.lastIndexOf('.')).toLowerCase()
    : '';
  // Build a CSS class per extension, for example: badge-ext-png.
  const extClass = fileExtension ? `badge-ext-${fileExtension.replace('.', '')}` : '';
  // User-facing extension label without dot, uppercased.
  const extLabel = fileExtension ? fileExtension.replace('.', '').toUpperCase() : '';

  // Resolve toolbar placement class.
  const toolbarClass = `zoom-toolbar toolbar-pos-${toolbarPosition}`;
  const icoVariants = options?.icoVariants ?? [];
  const hasIcoGallery = icoVariants.length > 1;
  const initialIcoVariantLabel = hasIcoGallery ? icoVariants[0].label : '';
  const icoGalleryMarkup = hasIcoGallery
    ? `<div class="ico-gallery" aria-label="ICO variants gallery">${icoVariants.map((variant, index) => `
      <button
        type="button"
        class="ico-gallery-item${index === 0 ? ' is-active' : ''}"
        data-image-source="${escapeHtml(variant.imageSource)}"
        data-size-label="${escapeHtml(variant.label)}"
        title="${escapeHtml(variant.label)}"
        aria-label="Show ${escapeHtml(variant.label)} icon"
        aria-pressed="${index === 0 ? 'true' : 'false'}"
      >
        <img src="${escapeHtml(variant.imageSource)}" alt="${escapeHtml(variant.label)} thumbnail" />
        <span>${escapeHtml(variant.label)}</span>
      </button>`).join('')}</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
  <title>Image Details</title>
  <link rel="stylesheet" href="${escapeHtml(styleUri.toString())}" />
  <link rel="stylesheet" href="${escapeHtml(webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'badge.css')).toString())}" />
  <link rel="stylesheet" href="${escapeHtml(contextMenuUris.style)}" />
</head>
<body>
  <div
    class="layout"
    data-file-path="${escapeHtml(details.absolutePath)}"
    data-file-size="${escapeHtml(details.sizeText)}"
    data-comparison="${options?.comparison ? escapeHtml(JSON.stringify(options.comparison)) : ''}"
    data-toolbar-green-accent-rgb="${escapeHtml(themeAccentRgb)}"
    data-preview-background-rgb="${escapeHtml(previewBackgroundRgb)}"
    data-unsavable-edits="${getUnsavableEdits(details.format)}"
    data-save-edits-to-original-file="${saveEditsToOriginalFile ? 'true' : 'false'}"
    data-can-undo-persisted-edit="${canUndoPersistedEdit ? 'true' : 'false'}"
    data-can-redo-persisted-edit="${canRedoPersistedEdit ? 'true' : 'false'}"
    data-gallery-navigation-enabled="${galleryNavigationEnabled ? 'true' : 'false'}"
    data-gallery-navigation-has-previous="${galleryHasPrevious ? 'true' : 'false'}"
    data-gallery-navigation-has-next="${galleryHasNext ? 'true' : 'false'}"
    data-gallery-navigation-position-label="${escapeHtml(galleryNavigationPositionLabel)}"
    data-loupe-diameter="${String(loupeDiameter)}"
    data-loupe-virtual-resolution="${String(loupeVirtualResolution)}"
    data-loupe-zoom-at-min-image-zoom="${String(loupeZoomAtMinImageZoom)}"
    data-loupe-zoom-at-max-image-zoom="${String(loupeZoomAtMaxImageZoom)}"
  >
    <section class="preview">
      <button
        id="gallery-nav-prev"
        type="button"
        class="gallery-nav-button gallery-nav-prev${galleryNavigationEnabled ? '' : ' is-hidden'}"
        aria-label="Previous image"
        title="Previous image"
        ${galleryHasPrevious ? '' : 'disabled'}
      >
        <span class="icon" aria-hidden="true">◀</span>
      </button>
      <button
        id="gallery-nav-next"
        type="button"
        class="gallery-nav-button gallery-nav-next${galleryNavigationEnabled ? '' : ' is-hidden'}"
        aria-label="Next image"
        title="Next image"
        ${galleryHasNext ? '' : 'disabled'}
      >
        <span class="icon" aria-hidden="true">▶</span>
      </button>
      <div id="gallery-nav-position" class="gallery-nav-position${galleryNavigationEnabled ? '' : ' is-hidden'}" aria-live="polite">${escapeHtml(galleryNavigationPositionLabel)}</div>
      <div class="${toolbarClass}" aria-label="Image tools">
        <div class="toolbar-group toolbar-group-zoom" role="group" aria-label="Zoom and framing controls">
          <button id="zoom-out" type="button" title="Zoom -" aria-label="Zoom -">
            <span class="icon" aria-hidden="true">−</span>
          </button>
          <button id="zoom-in" type="button" title="Zoom +" aria-label="Zoom +">
            <span class="icon" aria-hidden="true">＋</span>
          </button>
          <button id="zoom-reset" type="button" title="Zoom 100%" aria-label="Zoom 100%">
            <span class="icon" aria-hidden="true">◎</span>
          </button>
          <button id="zoom-fit" type="button" title="Fit to view" aria-label="Fit to view">
            <span class="icon" aria-hidden="true">⤢</span>
          </button>
          <button id="zoom-select" type="button" title="Zoom to selection" aria-label="Zoom to selection">
            <span class="icon" aria-hidden="true">▭</span>
          </button>
          <select id="zoom-level" class="zoom-level" title="Zoom level" aria-label="Zoom level">
            <option id="zoom-label" value="" hidden selected>Fit</option>
            <option value="fit">Fit</option>
            ${[0.25, 0.5, 1, 2, 4, 8, 16].map((level) => `<option value="${String(level)}">${String(level * 100)}%</option>`).join('')}
          </select>
        </div>
        <div class="toolbar-group toolbar-group-transform" role="group" aria-label="Transform controls">
          <button id="rotate-left" type="button" title="Rotate left 90°" aria-label="Rotate left 90 degrees">
            <span class="icon" aria-hidden="true">↺</span>
          </button>
          <button id="rotate-right" type="button" title="Rotate right 90°" aria-label="Rotate right 90 degrees">
            <span class="icon" aria-hidden="true">↻</span>
          </button>
          <button id="mirror-horizontal" type="button" title="Mirror horizontally" aria-label="Mirror horizontally">
            <span class="icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <rect x="3" y="4" width="14" height="12" rx="1.8" stroke="currentColor" stroke-width="1.3"/>
                <path d="M10 4.8v10.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-dasharray="1.6 1.6"/>
                <path d="M7.1 10l-1.9-1.7v3.4L7.1 10z" fill="currentColor"/>
                <path d="M12.9 10l1.9-1.7v3.4L12.9 10z" fill="currentColor"/>
              </svg>
            </span>
          </button>
          <button id="mirror-vertical" type="button" title="Mirror vertically" aria-label="Mirror vertically">
            <span class="icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <rect x="3" y="4" width="14" height="12" rx="1.8" stroke="currentColor" stroke-width="1.3"/>
                <path d="M4.8 10h10.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-dasharray="1.6 1.6"/>
                <path d="M10 7.1L8.3 5.2h3.4L10 7.1z" fill="currentColor"/>
                <path d="M10 12.9l-1.7 1.9h3.4L10 12.9z" fill="currentColor"/>
              </svg>
            </span>
          </button>
        </div>
        <div class="toolbar-group toolbar-group-crop" role="group" aria-label="Crop and history controls">
          <button id="crop-auto" type="button" title="Crop image" aria-label="Crop image" aria-pressed="false">
            <span class="icon" aria-hidden="true">✂</span>
          </button>
          <button id="crop-apply" type="button" class="is-hidden" title="Apply crop (Enter)" aria-label="Apply crop">
            <span class="icon" aria-hidden="true">✓</span>
          </button>
          <select id="crop-ratio" class="is-hidden" title="Crop aspect ratio" aria-label="Crop aspect ratio">
            <option value="free">Free</option>
            <option value="original">Original</option>
            ${['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16'].map((ratio) => `<option value="${ratio}">${ratio}</option>`).join('')}
          </select>
          <input id="crop-sensitivity" class="is-hidden" type="range" min="0" max="64" step="1" value="${String(autoCropSensitivity)}" title="Border detection sensitivity" aria-label="Border detection sensitivity">
          <button id="transform-undo" type="button" title="Reset crop or undo last transform" aria-label="Reset crop or undo last transform">
            <span class="icon" aria-hidden="true">↶</span>
          </button>
          <button id="transform-redo" type="button" title="Redo last transform" aria-label="Redo last transform">
            <span class="icon" aria-hidden="true">↷</span>
          </button>
        </div>
        <div class="toolbar-group toolbar-group-compare" role="group" aria-label="Compare controls">
          <button id="compare-tool" type="button" title="Before/after compare" aria-label="Before/after compare" aria-pressed="false">
            <span class="icon" aria-hidden="true">⇆</span>
          </button>
          <button id="compare-side-by-side" type="button" title="Side-by-side compare" aria-label="Side-by-side compare" aria-pressed="false">
            <span class="icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <rect x="2.5" y="4" width="6.5" height="11" rx="1.4" stroke="currentColor" stroke-width="1.4"/>
                <rect x="11" y="4" width="6.5" height="11" rx="1.4" stroke="currentColor" stroke-width="1.4"/>
                <path d="M10 5.2v8.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="1.8 1.8"/>
                <path d="M9.2 2.7l.65 1.35 1.5.18-1.1 1.02.3 1.47-1.35-.72-1.35.72.3-1.47-1.1-1.02 1.5-.18.65-1.35z" fill="currentColor"/>
              </svg>
            </span>
          </button>
          <button id="compare-difference" type="button" title="Show only what changed" aria-label="Show only what changed" aria-pressed="false">
            <span class="icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <path d="M10 5.4a5.4 5.4 0 0 1 0 9.2 5.4 5.4 0 0 1 0-9.2z" fill="currentColor"/>
                <circle cx="7.2" cy="10" r="5.4" stroke="currentColor" stroke-width="1.4"/>
                <circle cx="12.8" cy="10" r="5.4" stroke="currentColor" stroke-width="1.4"/>
              </svg>
            </span>
          </button>
        </div>
        <div class="toolbar-group toolbar-group-inspect" role="group" aria-label="Inspection controls">
          <button id="custom-background-toggle" type="button" title="Use custom background" aria-label="Use custom background" aria-pressed="false">
            <span class="icon" aria-hidden="true">◪</span>
          </button>
          <button id="antialiasing-toggle" type="button" title="Enable anti-aliasing" aria-label="Enable anti-aliasing" aria-pressed="false">
            <span class="icon" aria-hidden="true">AA</span>
          </button>
          <button id="pipette-tool" type="button" title="Color picker" aria-label="Color picker">
            <span class="icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <path d="M14.44 2.44a2.5 2.5 0 0 1 3.54 3.54l-1.13 1.13-3.54-3.54 1.13-1.13zm-2.2 2.2l3.54 3.54-9.19 9.19c-.2.2-.45.34-.72.4l-3.13.7a.5.5 0 0 1-.6-.6l.7-3.13c.06-.27.2-.52.4-.72l9.19-9.19z" fill="var(--vscode-icon-foreground)"/>
              </svg>
            </span>
          </button>
          <button id="info-toggle" type="button" title="Show/Hide info" aria-label="Show/Hide info">
            <span class="icon" aria-hidden="true">?</span>
          </button>
        </div>
        <div class="toolbar-group toolbar-group-file" role="group" aria-label="File controls">
          <button id="delete-image" type="button" title="Delete image" aria-label="Delete image">
            <span class="icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <path d="M7 3.5h6l.55 1.5H17a.75.75 0 0 1 0 1.5h-.7l-.62 8.03A2 2 0 0 1 13.69 16H6.31a2 2 0 0 1-1.99-1.47L3.7 6.5H3a.75.75 0 0 1 0-1.5h3.45L7 3.5zM8 3.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M8 8v4.5M12 8v4.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
              </svg>
            </span>
          </button>
        </div>
      </div>
      <div id="compare-controls" class="compare-controls is-hidden" data-mode="split" aria-label="Comparison controls">
        <div class="compare-toolbar-group compare-toolbar-group-source" role="group" aria-label="Comparison source controls">
          <button id="compare-pick" type="button" class="compare-pick-button" title="Choose comparison image" aria-label="Choose comparison image">
            <span class="icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <path d="M3.25 5.75a1.5 1.5 0 0 1 1.5-1.5h4.1l1.2 1.5h5.2a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H4.75a1.5 1.5 0 0 1-1.5-1.5v-8.5z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
                <path d="M10 8.1v4M8 10.1h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
              </svg>
            </span>
          </button>
          <button id="compare-swap" type="button" class="compare-swap-button" title="Swap images (hold X to do it temporarily)" aria-label="Swap images">
            <span class="icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <path d="M4 7h11.5M12.5 4l3 3-3 3M16 13H4.5M7.5 10l-3 3 3 3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </span>
          </button>
          <button id="compare-orientation" type="button" class="compare-orientation-button" aria-label="Switch to horizontal split" data-orientation="vertical">
            <span class="icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <rect x="3" y="3" width="14" height="14" rx="2" stroke="currentColor" stroke-width="1.4"/>
                <path d="M10 4v12" stroke="currentColor" stroke-width="1.4"/>
              </svg>
            </span>
          </button>
          <input id="compare-slider" type="range" min="0" max="100" value="50" step="1" aria-label="Comparison split" />
        </div>
        <div class="compare-toolbar-group compare-toolbar-group-diff-nav" role="group" aria-label="Difference navigation controls">
          <button id="compare-diff-prev" type="button" class="compare-diff-nav compare-diff-prev" aria-label="Previous difference" title="Previous difference (P)">
            <span class="icon" aria-hidden="true">◀</span>
          </button>
          <span id="compare-diff-index" class="compare-diff-nav compare-diff-index" aria-live="polite"></span>
          <button id="compare-diff-next" type="button" class="compare-diff-nav compare-diff-next" aria-label="Next difference" title="Next difference (N)">
            <span class="icon" aria-hidden="true">▶</span>
          </button>
        </div>
        <div class="compare-toolbar-group compare-toolbar-group-diff-display" role="group" aria-label="Difference display controls">
          <button id="compare-diff-target" type="button" class="compare-diff-nav compare-diff-target" aria-label="Show differences on left image" title="Show differences on left image" data-target="left">
            <span class="icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <rect x="2.5" y="3.5" width="7.5" height="13" rx="1.6" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.2"/>
                <rect x="10" y="3.5" width="7.5" height="13" rx="1.6" stroke="currentColor" stroke-width="1.2"/>
              </svg>
            </span>
          </button>
          <button id="compare-diff-all" type="button" class="compare-diff-nav compare-diff-all" aria-label="Show all differences" title="Show all differences" aria-pressed="false">
            <span class="icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <rect x="3" y="3" width="5.8" height="5.8" rx="1.1" stroke="currentColor" stroke-width="1.2"/>
                <rect x="11.2" y="3" width="5.8" height="5.8" rx="1.1" stroke="currentColor" stroke-width="1.2"/>
                <rect x="3" y="11.2" width="5.8" height="5.8" rx="1.1" stroke="currentColor" stroke-width="1.2"/>
                <rect x="11.2" y="11.2" width="5.8" height="5.8" rx="1.1" stroke="currentColor" stroke-width="1.2"/>
              </svg>
            </span>
          </button>
          <button id="compare-diff-zoom" type="button" class="compare-diff-nav compare-diff-zoom" aria-label="Zoom to the selected difference" title="Zoom to the selected difference" aria-pressed="false">
            <span class="icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
                <circle cx="10" cy="10" r="5.2" stroke="currentColor" stroke-width="1.2"/>
                <circle cx="10" cy="10" r="1.6" fill="currentColor"/>
                <path d="M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
              </svg>
            </span>
          </button>
          <label class="compare-diff-nav compare-diff-sensitivity" for="compare-diff-sensitivity" title="Differences sensitivity">
            <span class="compare-diff-sensitivity-label">Sensitivity</span>
            <input id="compare-diff-sensitivity" type="range" min="1" max="100" value="10" step="1" aria-label="Differences sensitivity" />
            <span id="compare-diff-sensitivity-value" class="compare-diff-sensitivity-value" aria-live="polite">10</span>
          </label>
        </div>
      </div>
      <canvas id="compare-diff-overlay" class="compare-diff-overlay is-hidden" aria-hidden="true"></canvas>
      <div id="compare-caption-first" class="compare-caption is-hidden"><span class="compare-caption-name"></span><span class="compare-caption-details"></span></div>
      <div id="compare-caption-second" class="compare-caption is-hidden"><span class="compare-caption-name"></span><span class="compare-caption-details"></span></div>
      <aside id="info-overlay" class="info-overlay is-hidden" aria-label="Image information">
        <div id="info-overlay-handle" class="info-overlay-handle" title="Move">
          <span class="drag-icon" aria-hidden="true">⋮⋮</span>
          <span class="drag-title">Image info</span>
        </div>
        <div class="meta-row compact">
          <span class="badge ${extClass}">${extLabel}</span>
          <span class="badge">${details.width} × ${details.height}</span>
          ${hasIcoGallery ? `<span id="selected-ico-size" class="badge">Selected size: ${escapeHtml(initialIcoVariantLabel)}</span>` : ''}
        </div>
        <div class="overview-map" aria-label="Image overview">
          <img id="overview-map-image" alt="Image overview thumbnail" />
          <div id="overview-map-viewport" class="overview-map-viewport" aria-hidden="true"></div>
        </div>
        <div id="pipette-hover-info" class="pipette-hover-info is-hidden" aria-live="polite">
          <div class="pipette-hover-row">
            <span class="pipette-hover-label">Pixel</span>
            <span id="pipette-hover-position">—</span>
          </div>
          <div class="pipette-hover-row">
            <span class="pipette-hover-label">Color</span>
            <span id="pipette-hover-color">—</span>
            <span id="pipette-hover-swatch" class="pipette-hover-swatch" aria-hidden="true"></span>
          </div>
          <label class="pipette-hover-row">
            <span class="pipette-hover-label">Format</span>
            <select id="pipette-color-format" class="pipette-color-format" title="Format of the copied color">
              ${['hex', 'rgb', 'hsl'].map((format) => `<option value="${format}"${format === pipetteColorFormat ? ' selected' : ''}>${format.toUpperCase()}</option>`).join('')}
            </select>
          </label>
        </div>
        <table class="info-table">${tableRows}</table>
      </aside>
      <div class="preview-scroll">
        <div class="preview-body">
          <img id="preview-image" crossorigin="anonymous" src="${escapeHtml(imageSource)}" alt="${escapeHtml(details.fileName)}" class="img-pixelated" />
          <img id="compare-image" crossorigin="anonymous" class="compare-image is-hidden img-pixelated" alt="Comparison image" />
          <div id="compare-amplifier" class="compare-amplifier is-hidden" aria-hidden="true"></div>
          <div id="compare-divider" class="compare-divider is-hidden" aria-hidden="true"></div>
          <div id="pipette-color-result" class="pipette-color-result"></div>
          <canvas id="pipette-zoom-loupe" width="64" height="64" class="pipette-zoom-loupe"></canvas>
        </div>
      </div>
      ${icoGalleryMarkup}
      <div id="zoom-selection-box" class="zoom-selection-box" aria-hidden="true"></div>
      <div id="crop-selection-box" class="crop-selection-box is-hidden" aria-hidden="true">
        <div id="crop-selection-grid" class="crop-selection-grid"></div>
        <div id="crop-selection-message" class="crop-selection-message is-hidden">No border detected. Drag to select an area.</div>
        <div id="crop-selection-dimension" class="crop-selection-dimension"></div>
        <div id="crop-selection-coordinate-nw" class="crop-selection-coordinate corner-nw"></div>
        <div id="crop-selection-coordinate-ne" class="crop-selection-coordinate corner-ne"></div>
        <div id="crop-selection-coordinate-se" class="crop-selection-coordinate corner-se"></div>
        <div id="crop-selection-coordinate-sw" class="crop-selection-coordinate corner-sw"></div>
        <div class="crop-selection-edge edge-n" data-crop-handle="n"></div>
        <div class="crop-selection-edge edge-e" data-crop-handle="e"></div>
        <div class="crop-selection-edge edge-s" data-crop-handle="s"></div>
        <div class="crop-selection-edge edge-w" data-crop-handle="w"></div>
        <div class="crop-selection-handle handle-nw" data-crop-handle="nw"></div>
        <div class="crop-selection-handle handle-ne" data-crop-handle="ne"></div>
        <div class="crop-selection-handle handle-se" data-crop-handle="se"></div>
        <div class="crop-selection-handle handle-sw" data-crop-handle="sw"></div>
        <div class="crop-selection-handle handle-n" data-crop-handle="n"></div>
        <div class="crop-selection-handle handle-e" data-crop-handle="e"></div>
        <div class="crop-selection-handle handle-s" data-crop-handle="s"></div>
        <div class="crop-selection-handle handle-w" data-crop-handle="w"></div>
      </div>
    </section>
  </div>
  ${[contextMenuUris.script, ...scriptUris].map((uri) => `<script src="${escapeHtml(uri)}" nonce="${nonce}"></script>`).join('\n  ')}
</body>
</html>`;
}

/**
 * Lists the edits that cannot be written back to a file format.
 *
 * @param format Image format.
 * @returns Edits disabled while changes are saved to the original file.
 */
function getUnsavableEdits(format: string): 'all' | 'crop' | '' {
  if (format === 'ICO') {
    return 'all';
  }
  return format === 'SVG' ? 'crop' : '';
}

/**
 * Builds a lightweight loading page shown immediately while the gallery is being prepared.
 *
 * @param webview Target webview instance.
 * @param folderPath Absolute path to the folder being opened.
 * @param extensionUri Extension root URI.
 * @param options Rendering options for the loading state.
 * @returns Complete HTML payload for the temporary loading webview.
 */
export function buildFolderGalleryLoadingWebview(
  webview: vscode.Webview,
  folderPath: string,
  extensionUri: vscode.Uri,
  options?: {
    themeAccentRgb?: string;
    title?: string;
    message?: string;
  }
): string {
  const mediaRootUri = vscode.Uri.joinPath(extensionUri, 'media');
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'imageGallery.css'));
  const folderName = path.basename(folderPath);
  const themeAccentRgb = options?.themeAccentRgb ?? '0,200,110';
  const title = options?.title?.trim() || 'Opening gallery...';
  const message = options?.message?.trim() || 'Scanning the folder and preparing previews.';

  const contentSecurityPolicy = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`
  ].join('; ');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
  <title>Gallery – ${escapeHtml(folderName)}</title>
  <link rel="stylesheet" href="${escapeHtml(styleUri.toString())}" />
</head>
<body
  data-toolbar-green-accent-rgb="${escapeHtml(themeAccentRgb)}"
  style="--toolbar-green-accent-rgb: ${escapeHtml(themeAccentRgb)};"
>
  <section class="gallery-loading" aria-live="polite" aria-busy="true">
    <div class="gallery-loading-card">
      <div class="gallery-loading-spinner" aria-hidden="true"></div>
      <h1 class="gallery-loading-title">${escapeHtml(title)}</h1>
      <p class="gallery-loading-folder">${escapeHtml(folderName)}</p>
      <p class="gallery-loading-text">${escapeHtml(message)}</p>
    </div>
  </section>
</body>
</html>`;
}

/**
 * Builds the image gallery HTML for a folder.
 *
 * @param webview Target webview instance.
 * @param folderPath Absolute path to the scanned folder.
 * @param imageFiles Absolute paths of images found directly in the folder.
 * @param extensionUri Extension root URI.
 * @returns Complete HTML payload for the gallery webview.
 */
export function buildFolderGalleryWebview(
  webview: vscode.Webview,
  folderPath: string,
  imageFiles: Array<{ filePath: string; name: string; type: string; size: number; width: number; height: number }>,
  extensionUri: vscode.Uri,
  options?: {
    themeAccentRgb?: string;
    includeSubfolders?: boolean;
    initialProgress?: {
      active?: boolean;
      completed?: number;
      total?: number;
      label?: string;
    };
  }
): string {
  const mediaRootUri = vscode.Uri.joinPath(extensionUri, 'media');
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'imageGallery.css'));
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'imageGallery.js'));

  const folderName = path.basename(folderPath);
  const imageCount = imageFiles.length;
  const countLabel = imageCount === 1 ? '1 image' : `${String(imageCount)} images`;
  const themeAccentRgb = options?.themeAccentRgb ?? '0,200,110';
  const progressLabel = options?.initialProgress?.label?.trim() || 'Loading gallery metadata...';
  const progressTotal = Math.max(0, Number.isFinite(options?.initialProgress?.total)
    ? Number(options?.initialProgress?.total)
    : imageCount);
  const progressCompleted = Math.max(0, Number.isFinite(options?.initialProgress?.completed)
    ? Number(options?.initialProgress?.completed)
    : 0);
  const progressRatio = progressTotal > 0 ? Math.max(0, Math.min(1, progressCompleted / progressTotal)) : 0;
  const progressPercent = Math.round(progressRatio * 100);
  const showInitialProgress = options?.initialProgress?.active === true;
  const includeSubfolders = options?.includeSubfolders === true;
  const subfoldersLabel = includeSubfolders ? 'Hide the images of the subfolders' : 'Show the images of the subfolders';
  const headerMarkup = `
    <header class="gallery-header" aria-label="Gallery toolbar">
      <div class="gallery-summary">
        <div class="gallery-count" aria-label="Image count">${escapeHtml(countLabel)}</div>
        <div id="gallery-load-progress" class="gallery-load-progress"${showInitialProgress ? '' : ' hidden'} aria-live="polite">
          <span id="gallery-load-progress-label" class="gallery-load-progress-label">${escapeHtml(`${progressLabel} ${String(progressPercent)}%`)}</span>
          <div class="gallery-load-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${String(progressPercent)}" aria-label="Gallery loading progress">
            <div id="gallery-load-progress-bar" class="gallery-load-progress-bar" style="width:${String(progressPercent)}%"></div>
          </div>
        </div>
      </div>
      <div class="gallery-toolbar-actions">
        <button
          id="subfolders-toggle-button"
          class="gallery-duplicate-button"
          type="button"
          aria-label="${subfoldersLabel}"
          title="${subfoldersLabel}"
          aria-pressed="${String(includeSubfolders)}"
        >
          <span class="gallery-duplicate-button-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
              <path d="M2.5 4.2h3.2l1.2 1.4h4.3v4.6H2.5z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
              <path d="M5 10.2v4.6h3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M8.8 12h3.2l1.2 1.4h4.3v3.4H8.8z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
            </svg>
          </span>
        </button>
        <button
          id="duplicate-search-toggle-button"
          class="gallery-duplicate-button"
          type="button"
          aria-label="Open duplicate search panel"
          title="Open duplicate search panel"
          aria-pressed="false"
        >
          <span class="gallery-duplicate-button-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="svg-inline-middle">
              <rect x="3" y="5" width="9" height="9" rx="1.8" stroke="currentColor" stroke-width="1.3"/>
              <rect x="8" y="2.5" width="9" height="9" rx="1.8" stroke="currentColor" stroke-width="1.3"/>
              <path d="M11.2 13.2h5.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
              <circle cx="9.8" cy="13.2" r="1.1" fill="currentColor"/>
            </svg>
          </span>
        </button>
        <button
          id="compare-selected-split-button"
          class="gallery-compare-button"
          type="button"
          aria-label="Compare 2 selected images with before/after"
          title="Select 2 images to compare with before/after"
          disabled
        >
          <span class="gallery-compare-button-icon" aria-hidden="true">⇆</span>
        </button>
        <button
          id="compare-selected-side-by-side-button"
          class="gallery-compare-button"
          type="button"
          aria-label="Compare 2 selected images side by side"
          title="Select 2 images to compare side by side"
          disabled
        >
          <span class="gallery-compare-button-icon" aria-hidden="true">
            ${SIDE_BY_SIDE_ICON}
          </span>
        </button>
        <button
          id="delete-selected-button"
          class="gallery-delete-button"
          type="button"
          aria-label="Remove selected images"
          title="Remove selected images"
          disabled
        >
          <span class="gallery-delete-button-icon" aria-hidden="true">
            ${TRASH_ICON}
          </span>
          <span id="gallery-selection-count" class="gallery-delete-button-count" aria-live="polite">0</span>
        </button>
      </div>
      <input
        id="thumbnail-size"
        class="gallery-thumbnail-size"
        type="range"
        aria-label="Thumbnail size"
        title="Thumbnail size (Ctrl/Cmd + wheel)"
      />
    </header>`;

  // The webview script fills the grid, or displays the empty state in it.
  const contentBody = `${headerMarkup}<div class="gallery-grid"></div>`;

  // Generate a secure nonce for inline scripts.
  const nonce = createWebviewNonce();
  const contentSecurityPolicy = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource}`,
    `script-src ${webview.cspSource} 'nonce-${nonce}'`
  ].join('; ');

  const contextMenuUris = getContextMenuUris(webview, mediaRootUri);
  const badgeCssUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'badge.css')).toString();
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
  <title>Gallery \u2013 ${escapeHtml(folderName)}</title>
  <link rel="stylesheet" href="${escapeHtml(styleUri.toString())}" />
  <link rel="stylesheet" href="${escapeHtml(badgeCssUri)}" />
  <link rel="stylesheet" href="${escapeHtml(contextMenuUris.style)}" />
</head>
<body
  data-gallery-id="${escapeHtml(folderPath)}"
  data-include-subfolders="${String(includeSubfolders)}"
  data-toolbar-green-accent-rgb="${escapeHtml(themeAccentRgb)}"
  style="--toolbar-green-accent-rgb: ${escapeHtml(themeAccentRgb)};"
>
  ${contentBody}
  <script src="${escapeHtml(contextMenuUris.script)}" nonce="${nonce}"></script>
  <script src="${escapeHtml(scriptUri.toString())}" nonce="${nonce}"></script>
</body>
</html>`;
}

/**
 * Builds the external duplicate-results webview panel HTML.
 *
 * @param webview Target webview instance.
 * @param folderPath Absolute path to the scanned folder.
 * @param extensionUri Extension root URI.
 * @returns Complete HTML payload for the duplicate-results panel.
 */
export function buildDuplicateResultsWebview(
  webview: vscode.Webview,
  folderPath: string,
  extensionUri: vscode.Uri,
  options?: {
    themeAccentRgb?: string;
  }
): string {
  const mediaRootUri = vscode.Uri.joinPath(extensionUri, 'media');
  const styleUris = ['imageGallery.css', 'badge.css', 'duplicateResults.css']
    .map((fileName) => webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, fileName)).toString());
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRootUri, 'duplicateResults.js'));
  const folderName = path.basename(folderPath);
  const themeAccentRgb = options?.themeAccentRgb ?? '0,200,110';
  const nonce = createWebviewNonce();
  const contentSecurityPolicy = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource}`,
    `script-src ${webview.cspSource} 'nonce-${nonce}'`
  ].join('; ');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
  <title>Duplicate Search – ${escapeHtml(folderName)}</title>
  ${styleUris.map((uri) => `<link rel="stylesheet" href="${escapeHtml(uri)}" />`).join('\n  ')}
</head>
<body
  data-toolbar-green-accent-rgb="${escapeHtml(themeAccentRgb)}"
  style="--toolbar-green-accent-rgb: ${escapeHtml(themeAccentRgb)};"
>
  <header class="gallery-header" aria-label="Duplicate search toolbar">
    <div class="gallery-summary">
      <div id="duplicate-search-status" class="gallery-count" aria-live="polite" hidden></div>
      <div id="duplicate-search-progress" class="gallery-load-progress" hidden aria-live="polite">
        <span id="duplicate-search-progress-label" class="gallery-load-progress-label">Comparing files... 0%</span>
        <div id="duplicate-search-progress-track" class="gallery-load-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Duplicate search progress">
          <div id="duplicate-search-progress-bar" class="gallery-load-progress-bar" style="width:0%"></div>
        </div>
      </div>
    </div>
    <div class="gallery-toolbar-actions">
      <div class="gallery-menu">
        <span class="gallery-menu-field gallery-menu-field-select">
          <select id="duplicate-mode" title="Images to search" aria-label="Images to search">
            <option value="identical">Identical</option>
            <option value="similar">Similar</option>
          </select>
        </span>
      </div>
      <button id="duplicate-search-run-button" class="gallery-toolbar-button" type="button" aria-label="Search duplicates" title="Search duplicates">
        <span id="duplicate-search-run-icon" aria-hidden="true">⟳</span>
        <span id="duplicate-search-run-label">Scan</span>
      </button>
      <div class="gallery-menu">
        <span class="gallery-menu-field gallery-menu-field-select">
          <select id="duplicate-selection-filter" title="Select files in every group" aria-label="Select files in every group"></select>
        </span>
        <span class="gallery-menu-field gallery-menu-field-search">
          <input
            id="duplicate-name-filter"
            class="gallery-menu-search-input"
            type="search"
            placeholder="Select names with..."
            spellcheck="false"
            aria-label="Select the files whose name contains this text"
            title="Select the files whose name contains this text, such as copy, (1) or .webp. One file of each group always stays unselected."
          />
        </span>
      </div>
      <button id="duplicate-delete-all-button" class="gallery-toolbar-button" type="button" aria-label="Delete the selected files of all groups" title="Delete the selected files of all groups" disabled>
        <span class="gallery-delete-button-icon" aria-hidden="true">${TRASH_ICON}</span>
        <span id="duplicate-selection-count" class="gallery-delete-button-count">0</span>
      </button>
      <div class="duplicate-nav" role="group" aria-label="Files of the selected group">
        <button id="duplicate-nav-prev-button" class="gallery-toolbar-button" type="button" aria-label="Show the previous file of the group" title="Show the previous file of the group" disabled>
          <span aria-hidden="true">◀</span>
        </button>
        <span id="duplicate-nav-position" class="duplicate-nav-position" aria-live="polite">-- / --</span>
        <button id="duplicate-nav-next-button" class="gallery-toolbar-button" type="button" aria-label="Show the next file of the group" title="Show the next file of the group" disabled>
          <span aria-hidden="true">▶</span>
        </button>
      </div>
    </div>
  </header>

  <main id="duplicate-groups-list" class="duplicate-groups-list" role="list" aria-label="Duplicate groups"></main>

  <template id="duplicate-actions-template">
    <div class="duplicate-group-actions">
      <button class="gallery-compare-button duplicate-group-compare" type="button">
        <span class="gallery-compare-button-icon" aria-hidden="true">${SIDE_BY_SIDE_ICON}</span>
      </button>
      <button class="gallery-toolbar-button duplicate-group-delete" type="button">
        <span class="gallery-delete-button-icon" aria-hidden="true">${TRASH_ICON}</span>
        <span class="gallery-delete-button-count"></span>
      </button>
    </div>
  </template>

  <script src="${escapeHtml(scriptUri.toString())}" nonce="${nonce}"></script>
</body>
</html>`;
}

/**
 * Builds an error page HTML for the custom editor.
 *
 * @param message Error message to display.
 * @returns Complete HTML payload for error display.
 */
export function buildErrorWebview(message: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Image Details</title>
</head>
<body>
  <h1>Unable to load image</h1>
  <p>${escapeHtml(message)}</p>
</body>
</html>`;
}

/**
 * Escapes an arbitrary string so it can be safely injected into HTML.
 *
 * @param value Raw string value.
 * @returns Escaped HTML-safe string.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
