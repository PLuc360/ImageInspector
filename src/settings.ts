/**
 * Extension settings and color resolution.
 */
import * as vscode from 'vscode';
import { ALL_SUBFOLDER_LEVELS } from './imageFiles';

export type PipetteColorFormat = 'hex' | 'rgb' | 'hsl';

/**
 * Checks a color format received from the settings or from a webview.
 *
 * @param value Candidate value.
 * @returns True when the format is supported.
 */
export function isPipetteColorFormat(value: unknown): value is PipetteColorFormat {
  return value === 'hex' || value === 'rgb' || value === 'hsl';
}

export interface ImageInspectorSettings {
  toolbarPosition: string;
  themeAccentRgb: string;
  previewBackgroundRgb: string;
  saveEditsToOriginalFile: boolean;
  /** Subfolder levels displayed by the galleries whose depth was never changed. */
  gallerySubfolderDepth: number;
  autoCropSensitivity: number;
  pipetteColorFormat: PipetteColorFormat;
  pipetteLoupeDiameter: number;
  pipetteLoupeVirtualResolution: number;
  pipetteLoupeZoomAtMinImageZoom: number;
  pipetteLoupeZoomAtMaxImageZoom: number;
}

export const DEFAULT_THEME_ACCENT_HEX = '#00C86E';
const DEFAULT_IMAGE_DETAILS_BACKGROUND_HEX_DARK_THEME = '#F3F3F3';
const DEFAULT_IMAGE_DETAILS_BACKGROUND_HEX_LIGHT_THEME = '#202020';

/**
 * Reads extension settings used by the webview.
 * @returns Normalized extension settings.
 */
export function getImageInspectorSettings(): ImageInspectorSettings {
  const imageInspectorConfig = vscode.workspace.getConfiguration('imageInspector');
  const themeAccentColor = imageInspectorConfig.get<string>('themeAccentColor', DEFAULT_THEME_ACCENT_HEX);
  const imageDetailsBackgroundColor = imageInspectorConfig.get<string>('imageDetailsBackgroundColor', '');

  const pipetteColorFormat = imageInspectorConfig.get<string>('pipetteColorFormat', 'hex');

  return {
    toolbarPosition: imageInspectorConfig.get<string>('toolbarPosition', 'top'),
    themeAccentRgb: resolveThemeAccentRgb(themeAccentColor),
    previewBackgroundRgb: resolvePreviewBackgroundRgb(imageDetailsBackgroundColor),
    saveEditsToOriginalFile: imageInspectorConfig.get<boolean>('saveEditsToOriginalFile', true),
    gallerySubfolderDepth: normalizeSubfolderDepth(imageInspectorConfig.get<number>('gallerySubfolderDepth', 1)),
    autoCropSensitivity: clampInteger(imageInspectorConfig.get<number>('autoCropSensitivity', 12), 0, 64),
    pipetteColorFormat: isPipetteColorFormat(pipetteColorFormat) ? pipetteColorFormat : 'hex',
    pipetteLoupeDiameter: clampInteger(imageInspectorConfig.get<number>('pipetteLoupeDiameter', 96), 48, 256),
    pipetteLoupeVirtualResolution: clampInteger(
      imageInspectorConfig.get<number>('pipetteLoupeVirtualResolution', 25),
      5,
      101
    ),
    pipetteLoupeZoomAtMinImageZoom: clampNumber(
      imageInspectorConfig.get<number>('pipetteLoupeZoomAtMinImageZoom', 6),
      0.25,
      100
    ),
    pipetteLoupeZoomAtMaxImageZoom: clampNumber(
      imageInspectorConfig.get<number>('pipetteLoupeZoomAtMaxImageZoom', 2),
      0.25,
      100
    )
  };
}

/**
 * Checks a number of subfolder levels received from the settings or from a webview.
 *
 * @param value Candidate value.
 * @returns Valid number of levels, or `ALL_SUBFOLDER_LEVELS`.
 */
export function normalizeSubfolderDepth(value: unknown): number {
  const depth = Math.trunc(Number(value));
  return Number.isFinite(depth) ? Math.max(ALL_SUBFOLDER_LEVELS, depth) : 0;
}

/**
 * Clamps a numeric value to a min/max range.
 * @param value Candidate value.
 * @param min Minimum allowed value.
 * @param max Maximum allowed value.
 * @returns Clamped value.
 */
function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Clamps and rounds a numeric value to an integer range.
 * @param value Candidate value.
 * @param min Minimum allowed value.
 * @param max Maximum allowed value.
 * @returns Clamped integer value.
 */
export function clampInteger(value: number, min: number, max: number): number {
  return Math.round(clampNumber(value, min, max));
}

/**
 * Resolves a user-provided accent color to a safe RGB tuple string.
 * @param candidateColor Hex color candidate from settings (#RRGGBB).
 * @returns RGB tuple string usable in CSS variables (e.g. "0,200,110").
 */
function resolveThemeAccentRgb(candidateColor: string): string {
  const normalizedColor = candidateColor.trim();
  const colorPattern = /^#([0-9a-fA-F]{6})$/;
  const match = colorPattern.exec(normalizedColor);

  if (!match) {
    return hexColorToRgbTuple(DEFAULT_THEME_ACCENT_HEX);
  }

  return hexColorToRgbTuple(`#${match[1].toUpperCase()}`);
}

/**
 * Resolves the preview background RGB tuple, falling back to a theme-adaptive default.
 * @param candidateColor Hex color candidate from settings (#RRGGBB) or empty string.
 * @returns RGB tuple string usable in CSS variables (e.g. "243,243,243").
 */
function resolvePreviewBackgroundRgb(candidateColor: string): string {
  const normalizedColor = candidateColor.trim();
  return hexColorToRgbTuple(
    /^#[0-9a-fA-F]{6}$/.test(normalizedColor) ? normalizedColor : getDefaultImageDetailsBackgroundHex()
  );
}

/**
 * Returns the theme-adaptive default preview background color.
 * @returns Hex color string used when the preview background setting is empty.
 */
function getDefaultImageDetailsBackgroundHex(): string {
  switch (vscode.window.activeColorTheme.kind) {
    case vscode.ColorThemeKind.Light:
    case vscode.ColorThemeKind.HighContrastLight:
      return DEFAULT_IMAGE_DETAILS_BACKGROUND_HEX_LIGHT_THEME;
    default:
      return DEFAULT_IMAGE_DETAILS_BACKGROUND_HEX_DARK_THEME;
  }
}

/**
 * Converts a hex color (#RRGGBB) to an RGB tuple string.
 * @param hexColor Hex color value.
 * @returns RGB tuple string (e.g. "255,0,0").
 */
function hexColorToRgbTuple(hexColor: string): string {
  const red = Number.parseInt(hexColor.slice(1, 3), 16);
  const green = Number.parseInt(hexColor.slice(3, 5), 16);
  const blue = Number.parseInt(hexColor.slice(5, 7), 16);
  return `${String(red)},${String(green)},${String(blue)}`;
}
