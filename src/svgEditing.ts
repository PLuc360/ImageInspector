/**
 * Rotation and mirroring of SVG markup.
 */
import * as fs from 'fs/promises';
import { Buffer } from 'buffer';

interface SvgLengthValue {
  rawValue: string;
  numericValue: number;
}

/**
 * Rotates an SVG file by rewriting its markup instead of rasterizing it.
 * @param filePath Absolute SVG file path.
 * @param direction Rotation direction (`left` or `right`).
 * @returns Rotated SVG bytes.
 */
export async function rotateSvgFile(filePath: string, direction: 'left' | 'right'): Promise<Buffer> {
  const svgContent = await fs.readFile(filePath, 'utf8');
  const rotatedSvgContent = rotateSvgMarkup(svgContent, direction);
  return Buffer.from(rotatedSvgContent, 'utf8');
}

/**
 * Mirrors an SVG file by rewriting its markup instead of rasterizing it.
 * @param filePath Absolute SVG file path.
 * @param axis Mirror axis (`horizontal` or `vertical`).
 * @returns Mirrored SVG bytes.
 */
export async function mirrorSvgFile(filePath: string, axis: 'horizontal' | 'vertical'): Promise<Buffer> {
  const svgContent = await fs.readFile(filePath, 'utf8');
  const mirroredSvgContent = mirrorSvgMarkup(svgContent, axis);
  return Buffer.from(mirroredSvgContent, 'utf8');
}

/**
 * Rotates raw SVG markup by wrapping the current content in a transformed group.
 * @param svgContent Original SVG markup.
 * @param direction Rotation direction (`left` or `right`).
 * @returns Updated SVG markup.
 */
function rotateSvgMarkup(svgContent: string, direction: 'left' | 'right'): string {
  const openingTagMatch = svgContent.match(/<svg\b[^>]*>/i);
  const closingTagIndex = svgContent.toLowerCase().lastIndexOf('</svg>');

  if (!openingTagMatch || closingTagIndex < 0) {
    throw new Error('Unsupported SVG markup.');
  }

  const openingTag = openingTagMatch[0];
  const openingTagStart = openingTagMatch.index ?? 0;
  const openingTagEnd = openingTagStart + openingTag.length;
  const prefix = svgContent.slice(0, openingTagStart);
  const innerMarkup = svgContent.slice(openingTagEnd, closingTagIndex);
  const suffix = svgContent.slice(closingTagIndex);

  const viewBoxMatch = openingTag.match(/\bviewBox\s*=\s*(["'])([^"']+)\1/i);
  const widthMatch = readSvgLengthAttribute(openingTag, 'width');
  const heightMatch = readSvgLengthAttribute(openingTag, 'height');

  const parsedViewBox = parseSvgViewBox(viewBoxMatch?.[2]);
  const sourceWidth = parsedViewBox?.width ?? widthMatch?.numericValue;
  const sourceHeight = parsedViewBox?.height ?? heightMatch?.numericValue;

  if (!sourceWidth || !sourceHeight) {
    throw new Error('Unable to determine SVG dimensions for rotation.');
  }

  const sourceMinX = parsedViewBox?.minX ?? 0;
  const sourceMinY = parsedViewBox?.minY ?? 0;
  const rotatedWidth = sourceHeight;
  const rotatedHeight = sourceWidth;
  const transform = direction === 'left'
    ? `translate(0 ${formatSvgNumber(sourceWidth)}) rotate(-90) translate(${formatSvgNumber(-sourceMinX)} ${formatSvgNumber(-sourceMinY)})`
    : `translate(${formatSvgNumber(sourceHeight)} 0) rotate(90) translate(${formatSvgNumber(-sourceMinX)} ${formatSvgNumber(-sourceMinY)})`;

  let updatedOpeningTag = setSvgAttribute(openingTag, 'viewBox', `0 0 ${formatSvgNumber(rotatedWidth)} ${formatSvgNumber(rotatedHeight)}`);

  if (widthMatch && heightMatch) {
    updatedOpeningTag = setSvgAttribute(updatedOpeningTag, 'width', heightMatch.rawValue);
    updatedOpeningTag = setSvgAttribute(updatedOpeningTag, 'height', widthMatch.rawValue);
  }

  const rotatedInnerMarkup = `<g transform="${transform}">${innerMarkup}</g>`;
  return `${prefix}${updatedOpeningTag}${rotatedInnerMarkup}${suffix}`;
}

/**
 * Mirrors raw SVG markup by wrapping the current content in a transformed group.
 * @param svgContent Original SVG markup.
 * @param axis Mirror axis (`horizontal` or `vertical`).
 * @returns Updated SVG markup.
 */
function mirrorSvgMarkup(svgContent: string, axis: 'horizontal' | 'vertical'): string {
  const openingTagMatch = svgContent.match(/<svg\b[^>]*>/i);
  const closingTagIndex = svgContent.toLowerCase().lastIndexOf('</svg>');

  if (!openingTagMatch || closingTagIndex < 0) {
    throw new Error('Unsupported SVG markup.');
  }

  const openingTag = openingTagMatch[0];
  const openingTagStart = openingTagMatch.index ?? 0;
  const openingTagEnd = openingTagStart + openingTag.length;
  const prefix = svgContent.slice(0, openingTagStart);
  const innerMarkup = svgContent.slice(openingTagEnd, closingTagIndex);
  const suffix = svgContent.slice(closingTagIndex);

  const viewBoxMatch = openingTag.match(/\bviewBox\s*=\s*(["'])([^"']+)\1/i);
  const widthMatch = readSvgLengthAttribute(openingTag, 'width');
  const heightMatch = readSvgLengthAttribute(openingTag, 'height');

  const parsedViewBox = parseSvgViewBox(viewBoxMatch?.[2]);
  const sourceWidth = parsedViewBox?.width ?? widthMatch?.numericValue;
  const sourceHeight = parsedViewBox?.height ?? heightMatch?.numericValue;

  if (!sourceWidth || !sourceHeight) {
    throw new Error('Unable to determine SVG dimensions for mirroring.');
  }

  const sourceMinX = parsedViewBox?.minX ?? 0;
  const sourceMinY = parsedViewBox?.minY ?? 0;
  const mirrorTranslateX = (sourceMinX * 2) + sourceWidth;
  const mirrorTranslateY = (sourceMinY * 2) + sourceHeight;
  const transform = axis === 'horizontal'
    ? `translate(${formatSvgNumber(mirrorTranslateX)} 0) scale(-1 1)`
    : `translate(0 ${formatSvgNumber(mirrorTranslateY)}) scale(1 -1)`;

  const mirroredInnerMarkup = `<g transform="${transform}">${innerMarkup}</g>`;
  return `${prefix}${openingTag}${mirroredInnerMarkup}${suffix}`;
}

/**
 * Reads a numeric SVG length attribute when available.
 * @param openingTag Raw `<svg ...>` opening tag.
 * @param attributeName Attribute name to read.
 * @returns Parsed attribute data when numeric.
 */
function readSvgLengthAttribute(openingTag: string, attributeName: string): SvgLengthValue | undefined {
  const attributePattern = new RegExp(`\\b${attributeName}\\s*=\\s*(["'])([^"']+)\\1`, 'i');
  const attributeMatch = openingTag.match(attributePattern);
  if (!attributeMatch) {
    return undefined;
  }

  const rawValue = attributeMatch[2].trim();
  const numericMatch = rawValue.match(/^[-+]?\d*\.?\d+(?:e[-+]?\d+)?(?:px)?$/i);
  if (!numericMatch) {
    return undefined;
  }

  const numericValue = Number.parseFloat(rawValue);
  if (!Number.isFinite(numericValue)) {
    return undefined;
  }

  return {
    rawValue,
    numericValue
  };
}

/**
 * Parses an SVG viewBox attribute into numeric coordinates.
 * @param value Raw viewBox value.
 * @returns Parsed viewBox numbers when valid.
 */
function parseSvgViewBox(value: string | undefined): { minX: number; minY: number; width: number; height: number } | undefined {
  if (!value) {
    return undefined;
  }

  const parts = value
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number.parseFloat(part));

  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    return undefined;
  }

  return {
    minX: parts[0],
    minY: parts[1],
    width: parts[2],
    height: parts[3]
  };
}

/**
 * Replaces or inserts a single SVG attribute on the root `<svg>` tag.
 * @param openingTag Raw `<svg ...>` opening tag.
 * @param attributeName Attribute name to update.
 * @param attributeValue Attribute value to set.
 * @returns Updated opening tag.
 */
function setSvgAttribute(openingTag: string, attributeName: string, attributeValue: string): string {
  const attributePattern = new RegExp(`(\\b${attributeName}\\s*=\\s*)(["'])[^"']*\\2`, 'i');
  if (attributePattern.test(openingTag)) {
    return openingTag.replace(attributePattern, `$1"${attributeValue}"`);
  }

  return openingTag.replace(/>$/, ` ${attributeName}="${attributeValue}">`);
}

/**
 * Formats numeric SVG values without trailing decimal noise.
 * @param value Number to format.
 * @returns Compact SVG-friendly number string.
 */
function formatSvgNumber(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }

  return Number.parseFloat(value.toFixed(6)).toString();
}
