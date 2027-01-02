/**
 * Detection and display of the differences between compared images.
 */

const DIFF_ANALYSIS_MAX_DIMENSION_MIN = 2048;
const DIFF_ANALYSIS_MAX_DIMENSION_MAX = 8192;
const DIFF_THRESHOLD_MIN = 0.08;
const DIFF_THRESHOLD_MAX = 20;
/** Zoom on a difference: part of the view it covers at most, and largest magnification. */
const DIFF_ZOOM_VIEW_RATIO = 1 / 3;
const DIFF_ZOOM_MAX = 8;
/** Text shown instead of the position when there is no difference to browse, and its tooltip. */
const DIFF_STATUS_TEXTS = {
  pending: ['Analyzing…', ''],
  identical: ['Identical', 'Every pixel is the same'],
  none: ['No visible difference', 'Increase the sensitivity to detect smaller changes'],
  'different-proportions': ['Different proportions', 'Only images with the same proportions can be compared automatically'],
  failed: ['Analysis failed', 'The images could not be read']
};

/**
 * Indicates whether the current mode shows the differences found by the analysis.
 *
 * @returns {boolean} True in side-by-side and difference modes.
 */
function isDifferenceAnalysisActive() {
  return isSideBySideCompareActive() || isCompareModeActive('difference');
}

/**
 * Returns the smallest color difference to report for the chosen sensitivity.
 *
 * @returns {number} Difference, out of 255.
 */
function getDifferenceThreshold() {
  return DIFF_THRESHOLD_MIN + (1 - compareDiffSensitivity / 100) ** 2 * (DIFF_THRESHOLD_MAX - DIFF_THRESHOLD_MIN);
}

/**
 * Returns the icon, title and label for a given diff overlay target side.
 *
 * @param {'left'|'right'|'both'} target Which image(s) to highlight differences on.
 * @returns {{ iconSvg: string, title: string, label: string }}
 */
function getCompareDiffTargetPresentation(target) {
  if (target === 'right') {
    return {
      iconSvg: COMPARE_DIFF_TARGET_RIGHT_ICON_SVG,
      title: 'Show differences on right image',
      label: 'right'
    };
  }

  if (target === 'both') {
    return {
      iconSvg: COMPARE_DIFF_TARGET_BOTH_ICON_SVG,
      title: 'Show differences on both images',
      label: 'both'
    };
  }

  return {
    iconSvg: COMPARE_DIFF_TARGET_LEFT_ICON_SVG,
    title: 'Show differences on left image',
    label: 'left'
  };
}

/**
 * Updates the position label and the buttons used to browse the differences.
 */
function updateCompareDiffNavigationUi() {
  const regionCount = compareDiffRegions.length;
  const hasRegions = regionCount > 0;
  const isShowingAll = compareDiffShowAllEnabled && hasRegions;

  if (compareDiffIndexLabel) {
    const [statusText, statusTitle] = DIFF_STATUS_TEXTS[compareDiffStatus];
    const position = isShowingAll ? `All (${String(regionCount)})` : `${String(compareDiffCurrentIndex + 1)}/${String(regionCount)}`;
    compareDiffIndexLabel.textContent = hasRegions ? position : statusText;
    compareDiffIndexLabel.title = hasRegions ? '' : statusTitle;
  }

  if (compareDiffPrevButton) {
    compareDiffPrevButton.disabled = !hasRegions || isShowingAll || compareDiffCurrentIndex <= 0;
  }

  if (compareDiffNextButton) {
    compareDiffNextButton.disabled = !hasRegions || isShowingAll || compareDiffCurrentIndex >= regionCount - 1;
  }

  if (compareDiffTargetButton) {
    const targetPresentation = getCompareDiffTargetPresentation(compareDiffOverlayTarget);
    compareDiffTargetButton.dataset.target = targetPresentation.label;
    compareDiffTargetButton.setAttribute('title', targetPresentation.title);
    compareDiffTargetButton.setAttribute('aria-label', targetPresentation.title);

    const iconElement = compareDiffTargetButton.querySelector('.icon');
    if (iconElement) {
      iconElement.innerHTML = targetPresentation.iconSvg;
    }
  }

  if (compareDiffAllButton) {
    const title = isShowingAll ? 'Show selected difference only' : 'Show all differences';
    compareDiffAllButton.disabled = !hasRegions;
    compareDiffAllButton.classList.toggle('is-active', isShowingAll);
    compareDiffAllButton.setAttribute('aria-pressed', isShowingAll ? 'true' : 'false');
    compareDiffAllButton.setAttribute('title', title);
    compareDiffAllButton.setAttribute('aria-label', title);
  }

  if (compareDiffZoomButton) {
    compareDiffZoomButton.disabled = !hasRegions;
    compareDiffZoomButton.classList.toggle('is-active', compareDiffZoomEnabled);
    compareDiffZoomButton.setAttribute('aria-pressed', compareDiffZoomEnabled ? 'true' : 'false');
  }
}

/**
 * Centers the selected difference, large enough to be examined but with its surroundings.
 */
function zoomToActiveDifference() {
  const region = compareDiffRegions[compareDiffCurrentIndex];
  if (!region || !image || !preview) {
    return;
  }

  const pane = getMainPaneRect();
  const regionWidth = (region.maxXRatio - region.minXRatio) * image.naturalWidth;
  const regionHeight = (region.maxYRatio - region.minYRatio) * image.naturalHeight;
  const nextZoom = Math.min(
    (pane.width * DIFF_ZOOM_VIEW_RATIO) / regionWidth,
    (pane.height * DIFF_ZOOM_VIEW_RATIO) / regionHeight,
    DIFF_ZOOM_MAX * getActualSizeZoom()
  );
  if (nextZoom <= getFitZoom()) {
    setFitMode();
    return;
  }

  setZoom(nextZoom);
  // The scrollbars may have appeared.
  const nextPane = getMainPaneRect();
  scrollToImagePoint(
    {
      x: ((region.minXRatio + region.maxXRatio) / 2) * image.naturalWidth,
      y: ((region.minYRatio + region.maxYRatio) / 2) * image.naturalHeight
    },
    { x: nextPane.left + nextPane.width / 2, y: nextPane.top + nextPane.height / 2 }
  );
}

/**
 * Selects the next or previous difference.
 *
 * @param {1 | -1} step Direction.
 */
function selectNextDifference(step) {
  const nextIndex = compareDiffCurrentIndex + step;
  if (!isDifferenceAnalysisActive() || compareDiffShowAllEnabled || nextIndex < 0 || nextIndex >= compareDiffRegions.length) {
    return;
  }

  compareDiffCurrentIndex = nextIndex;
  if (compareDiffZoomEnabled) {
    zoomToActiveDifference();
  }
  renderCompareDifferenceOverlay();
}

/**
 * Draws the frame and the number of one difference.
 *
 * @param {CanvasRenderingContext2D} context Overlay context, in CSS pixels relative to the preview.
 * @param {{ left: number; top: number; right: number; bottom: number }} area Visible area, relative to the preview.
 * @param {{ left: number; top: number; width: number; height: number }} frame Position of the difference, relative to the preview.
 * @param {number} regionIndex Zero-based index used for the 'D#' label.
 */
function drawCompareDifferenceFrame(context, area, frame, regionIndex) {
  const isActive = regionIndex === compareDiffCurrentIndex;
  const left = Math.round(frame.left);
  const top = Math.round(frame.top);
  context.strokeStyle = isActive ? 'rgba(255, 74, 87, 0.98)' : 'rgba(255, 130, 142, 0.9)';
  context.lineWidth = isActive ? 2 : 1.5;
  context.strokeRect(left, top, Math.max(2, Math.round(frame.width)), Math.max(2, Math.round(frame.height)));

  const label = `D${String(regionIndex + 1)}`;
  const labelWidth = context.measureText(label).width + 8;
  const labelHeight = 16;
  const labelTop = Math.max(area.top, top - labelHeight);
  context.fillStyle = isActive ? 'rgba(255, 74, 87, 0.95)' : 'rgba(255, 130, 142, 0.9)';
  context.fillRect(left, labelTop, labelWidth, labelHeight);
  context.fillStyle = '#ffffff';
  context.fillText(label, left + 4, labelTop + 2);
}

/**
 * Draws the frames of the selected difference, or of all of them, on the visible part of the images.
 *
 * The overlay only covers the preview: a canvas as large as a zoomed image would exceed the browser limits.
 */
function renderCompareDifferenceOverlay() {
  updateCompareDiffNavigationUi();
  const context = compareDiffOverlay?.getContext('2d');
  if (!context || !preview || !image) {
    return;
  }

  const isVisible = isDifferenceAnalysisActive() && compareDiffRegions.length > 0;
  compareDiffOverlay.classList.toggle('is-hidden', !isVisible);
  if (!isVisible) {
    return;
  }

  const ratio = window.devicePixelRatio;
  const width = Math.round(preview.clientWidth * ratio);
  const height = Math.round(preview.clientHeight * ratio);
  if (compareDiffOverlay.width !== width || compareDiffOverlay.height !== height) {
    compareDiffOverlay.width = width;
    compareDiffOverlay.height = height;
    compareDiffOverlay.style.width = `${String(preview.clientWidth)}px`;
    compareDiffOverlay.style.height = `${String(preview.clientHeight)}px`;
  }

  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, preview.clientWidth, preview.clientHeight);
  context.lineJoin = 'round';
  context.font = `600 11px ${getComputedStyle(document.body).fontFamily}`;
  context.textBaseline = 'top';

  const origin = preview.getBoundingClientRect();
  const regionIndexes = compareDiffShowAllEnabled ? [...compareDiffRegions.keys()] : [compareDiffCurrentIndex];
  const ignoredAreaIndex = { left: 1, right: 0 }[compareDiffOverlayTarget];
  getImageAreas().forEach((screenArea, areaIndex) => {
    if (isSideBySideCompareActive() && areaIndex === ignoredAreaIndex) {
      return;
    }

    const imageRect = screenArea.image.getBoundingClientRect();
    const area = {
      left: screenArea.left - origin.left,
      top: screenArea.top - origin.top,
      right: screenArea.right - origin.left,
      bottom: screenArea.bottom - origin.top
    };
    context.save();
    context.beginPath();
    context.rect(area.left, area.top, area.right - area.left, area.bottom - area.top);
    context.clip();
    for (const regionIndex of regionIndexes) {
      const region = compareDiffRegions[regionIndex];
      const frame = {
        left: imageRect.left - origin.left + region.minXRatio * imageRect.width,
        top: imageRect.top - origin.top + region.minYRatio * imageRect.height,
        width: (region.maxXRatio - region.minXRatio) * imageRect.width,
        height: (region.maxYRatio - region.minYRatio) * imageRect.height
      };
      const isOnScreen = frame.left <= area.right && frame.left + frame.width >= area.left
        && frame.top <= area.bottom && frame.top + frame.height >= area.top;
      if (isOnScreen) {
        drawCompareDifferenceFrame(context, area, frame, regionIndex);
      }
    }
    context.restore();
  });
}

/**
 * Forgets the differences found for the previous images.
 */
function clearCompareDifferences() {
  window.clearTimeout(compareDiffTimeoutId);
  stopCompareDifferenceWorker();
  compareDiffRegions = [];
  compareDiffCurrentIndex = -1;
  compareDiffShowAllEnabled = false;
  renderCompareDifferenceOverlay();
}

/**
 * Compares the pixels of two images and groups the differences into regions.
 *
 * Re-encoding or resizing a photo changes most of its pixels a little, in both directions. These
 * changes cancel out once averaged over a few pixels, unlike real ones, so images that differ
 * everywhere are compared this way. Images that are mostly unchanged are compared pixel by pixel.
 *
 * This function runs in a worker built from its source code, so it must not use anything outside its body.
 *
 * @param {{ basePixels: Uint8ClampedArray, comparePixels: Uint8ClampedArray, width: number, height: number, threshold: number, sensitivityRatio: number }} input
 *   RGBA pixels of both images at the same size, smallest difference to report out of 255, and sensitivity in [0, 1].
 * @returns {{ isIdentical: boolean, regions: object[] }} Whether all pixels are equal, and the regions sorted by decreasing
 *   size, with bounds relative to the image dimensions.
 */
function findDifferenceRegions({ basePixels, comparePixels, width, height, threshold, sensitivityRatio }) {
  const AVERAGE_RADIUS = 2;
  // Edges and textures are where encoders and resizing make the largest errors.
  const TEXTURE_TOLERANCE = 0.3 * (1 - sensitivityRatio ** 4);
  const TILE_SIZE = 16;
  const TEXTURED_TILE_MIN_GRADIENT = 2;
  const UNCHANGED_TILES_MIN_RATIO = 0.2;
  // Changes closer than this are shown as one.
  const cellSize = Math.min(8, Math.max(1, Math.round(Math.max(width, height) / 128)));

  /**
   * Returns the color change between a pixel and its right and bottom neighbors.
   *
   * @param {number} x Column.
   * @param {number} y Row.
   * @returns {number} Sum of both changes of the green channel, close to the luminance.
   */
  const getGradient = (x, y) => {
    const offset = (y * width + x) * 4 + 1;
    return (x + 1 < width ? Math.abs(basePixels[offset] - basePixels[offset + 4]) : 0)
      + (y + 1 < height ? Math.abs(basePixels[offset] - basePixels[offset + width * 4]) : 0);
  };

  let isIdentical = true;
  let texturedTiles = 0;
  let unchangedTexturedTiles = 0;
  for (let tileY = 0; tileY < height; tileY += TILE_SIZE) {
    for (let tileX = 0; tileX < width; tileX += TILE_SIZE) {
      const endX = Math.min(width, tileX + TILE_SIZE);
      const endY = Math.min(height, tileY + TILE_SIZE);
      let isUnchanged = true;
      let gradientSum = 0;
      for (let y = tileY; y < endY; y += 1) {
        for (let x = tileX; x < endX; x += 1) {
          const offset = (y * width + x) * 4;
          isUnchanged &&= basePixels[offset] === comparePixels[offset]
            && basePixels[offset + 1] === comparePixels[offset + 1]
            && basePixels[offset + 2] === comparePixels[offset + 2]
            && basePixels[offset + 3] === comparePixels[offset + 3];
          gradientSum += getGradient(x, y);
        }
      }
      isIdentical &&= isUnchanged;
      if (gradientSum >= TEXTURED_TILE_MIN_GRADIENT * (endX - tileX) * (endY - tileY)) {
        texturedTiles += 1;
        unchangedTexturedTiles += isUnchanged ? 1 : 0;
      }
    }
  }
  if (isIdentical) {
    return { isIdentical, regions: [] };
  }

  const isMostlyUnchanged = unchangedTexturedTiles >= texturedTiles * UNCHANGED_TILES_MIN_RATIO;
  const radius = isMostlyUnchanged ? 0 : AVERAGE_RADIUS;
  const textureTolerance = isMostlyUnchanged ? 0 : TEXTURE_TOLERANCE;

  const columnCount = Math.ceil(width / cellSize);
  const rowCount = Math.ceil(height / cellSize);
  const cells = new Map();
  // Signed red, green, blue and alpha differences, then gradient, of the rows around the current one.
  const MEASURE_COUNT = 5;
  const columnSums = new Float64Array(width * MEASURE_COUNT);

  /**
   * Adds or removes one row of pixels from the column sums.
   *
   * @param {number} y Row, ignored outside the image.
   * @param {1 | -1} sign Whether the row is added or removed.
   */
  const updateColumnSums = (y, sign) => {
    if (y < 0 || y >= height) {
      return;
    }
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const sumOffset = x * MEASURE_COUNT;
      for (let channel = 0; channel < 4; channel += 1) {
        columnSums[sumOffset + channel] += sign * (basePixels[offset + channel] - comparePixels[offset + channel]);
      }
      if (textureTolerance > 0) {
        columnSums[sumOffset + 4] += sign * getGradient(x, y);
      }
    }
  };

  for (let y = 0; y < radius; y += 1) {
    updateColumnSums(y, 1);
  }
  const sums = new Float64Array(MEASURE_COUNT);
  for (let y = 0; y < height; y += 1) {
    updateColumnSums(y + radius, 1);
    updateColumnSums(y - radius - 1, -1);
    const areaHeight = Math.min(height, y + radius + 1) - Math.max(0, y - radius);
    sums.fill(0);
    for (let x = -radius; x < width; x += 1) {
      for (let measure = 0; measure < MEASURE_COUNT; measure += 1) {
        sums[measure] += (x + radius < width ? columnSums[(x + radius) * MEASURE_COUNT + measure] : 0)
          - (x - radius > 0 ? columnSums[(x - radius - 1) * MEASURE_COUNT + measure] : 0);
      }
      if (x < 0) {
        continue;
      }

      const area = areaHeight * (Math.min(width, x + radius + 1) - Math.max(0, x - radius));
      const colorDelta = (Math.abs(sums[0]) + Math.abs(sums[1]) + Math.abs(sums[2])) / 3;
      const delta = (colorDelta * 0.85 + Math.abs(sums[3]) * 0.15) / area;
      if (delta < threshold + (textureTolerance * sums[4]) / (2 * area)) {
        continue;
      }

      const cellIndex = Math.floor(y / cellSize) * columnCount + Math.floor(x / cellSize);
      const cell = cells.get(cellIndex);
      if (cell) {
        cell.pixelCount += 1;
        cell.minX = Math.min(cell.minX, x);
        cell.maxX = Math.max(cell.maxX, x);
        cell.maxY = y;
      } else {
        cells.set(cellIndex, { pixelCount: 1, minX: x, minY: y, maxX: x, maxY: y });
      }
    }
  }

  const regions = [];
  for (const [rootIndex, root] of cells) {
    // Deleting the visited cells is safe while iterating over a map.
    cells.delete(rootIndex);
    const region = { ...root };
    const pending = [rootIndex];
    while (pending.length > 0) {
      const cellIndex = pending.pop();
      const column = cellIndex % columnCount;
      const row = Math.floor(cellIndex / columnCount);
      for (let nextRow = Math.max(0, row - 1); nextRow <= Math.min(rowCount - 1, row + 1); nextRow += 1) {
        for (let nextColumn = Math.max(0, column - 1); nextColumn <= Math.min(columnCount - 1, column + 1); nextColumn += 1) {
          const nextIndex = nextRow * columnCount + nextColumn;
          const cell = cells.get(nextIndex);
          if (cell) {
            cells.delete(nextIndex);
            pending.push(nextIndex);
            region.pixelCount += cell.pixelCount;
            region.minX = Math.min(region.minX, cell.minX);
            region.minY = Math.min(region.minY, cell.minY);
            region.maxX = Math.max(region.maxX, cell.maxX);
            region.maxY = Math.max(region.maxY, cell.maxY);
          }
        }
      }
    }
    regions.push(region);
  }

  const keptRegions = [];
  const maxRegionCount = Math.round(48 + sensitivityRatio * 1952);
  for (const region of regions.sort((left, right) => right.pixelCount - left.pixelCount)) {
    if (keptRegions.length >= maxRegionCount) {
      break;
    }
    const isInsideAnother = keptRegions.some((kept) => (
      region.minX >= kept.minX && region.maxX <= kept.maxX && region.minY >= kept.minY && region.maxY <= kept.maxY
    ));
    if (!isInsideAnother) {
      keptRegions.push(region);
    }
  }

  return {
    isIdentical,
    regions: keptRegions.map((region) => ({
      minXRatio: region.minX / width,
      minYRatio: region.minY / height,
      maxXRatio: (region.maxX + 1) / width,
      maxYRatio: (region.maxY + 1) / height
    }))
  };
}

/**
 * Reads the pixels of both images at the size of the smallest one, or less for very large images.
 *
 * @returns {object} Input of `findDifferenceRegions`.
 */
function readComparedPixels() {
  const sensitivityRatio = compareDiffSensitivity / 100;
  const maxDimension = DIFF_ANALYSIS_MAX_DIMENSION_MIN
    + (sensitivityRatio ** 2) * (DIFF_ANALYSIS_MAX_DIMENSION_MAX - DIFF_ANALYSIS_MAX_DIMENSION_MIN);
  const commonWidth = Math.min(image.naturalWidth, compareImage.naturalWidth);
  const commonHeight = Math.min(image.naturalHeight, compareImage.naturalHeight);
  const scale = Math.min(1, maxDimension / Math.max(commonWidth, commonHeight));
  const width = Math.max(1, Math.round(commonWidth * scale));
  const height = Math.max(1, Math.round(commonHeight * scale));

  const [basePixels, comparePixels] = [image, compareImage].map((sourceImage) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    // Averages the source pixels, where the nearest one alone would hide the changes around it.
    context.imageSmoothingQuality = 'high';
    context.drawImage(sourceImage, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  });

  return { basePixels, comparePixels, width, height, threshold: getDifferenceThreshold(), sensitivityRatio };
}

/**
 * Stops the worker of the current analysis, if any.
 */
function stopCompareDifferenceWorker() {
  compareDiffWorker?.terminate();
  compareDiffWorker = null;
}

/**
 * Displays the result of an analysis, keeping the selected position when possible.
 *
 * @param {string} status Key of `DIFF_STATUS_TEXTS`, shown when there is no region.
 * @param {object[]} [regions] Regions returned by `findDifferenceRegions`.
 */
function applyCompareDifferenceResult(status, regions = []) {
  compareDiffStatus = status;
  compareDiffRegions = regions;
  compareDiffCurrentIndex = regions.length > 0 ? clamp(compareDiffCurrentIndex, 0, regions.length - 1) : -1;
  renderCompareDifferenceOverlay();
}

/**
 * Analyzes the loaded images in a worker, so the interface stays responsive.
 */
function runCompareDifferenceAnalysis() {
  if (!isDifferenceAnalysisActive() || !image.complete || !compareImage.complete) {
    // The analysis is scheduled again when the images are loaded.
    return;
  }

  if (image.naturalWidth <= 0 || compareImage.naturalWidth <= 0) {
    applyCompareDifferenceResult('failed');
    return;
  }

  if (!haveSameProportions()) {
    applyCompareDifferenceResult('different-proportions');
    return;
  }

  let input;
  try {
    input = readComparedPixels();
  } catch {
    applyCompareDifferenceResult('failed');
    return;
  }

  const workerSource = `${findDifferenceRegions.toString()}
    self.onmessage = (event) => self.postMessage(findDifferenceRegions(event.data));`;
  const workerUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
  const worker = new Worker(workerUrl);
  const isReadAtFullSize = input.width === image.naturalWidth && input.width === compareImage.naturalWidth;
  URL.revokeObjectURL(workerUrl);
  compareDiffWorker = worker;

  worker.addEventListener('message', (event) => {
    if (worker === compareDiffWorker) {
      stopCompareDifferenceWorker();
      applyCompareDifferenceResult(event.data.isIdentical && isReadAtFullSize ? 'identical' : 'none', event.data.regions);
    }
  });
  worker.addEventListener('error', () => {
    if (worker === compareDiffWorker) {
      stopCompareDifferenceWorker();
      applyCompareDifferenceResult('failed');
    }
  });
  worker.postMessage(input, [input.basePixels.buffer, input.comparePixels.buffer]);
}

/**
 * Schedules a fresh diff analysis, replacing the pending or running one.
 *
 * @param {number} [delayMs] Delay before starting, used to group successive setting changes.
 */
function scheduleCompareDifferenceAnalysis(delayMs = 0) {
  window.clearTimeout(compareDiffTimeoutId);
  stopCompareDifferenceWorker();
  compareDiffStatus = 'pending';
  compareDiffRegions = [];
  renderCompareDifferenceOverlay();
  compareDiffTimeoutId = window.setTimeout(runCompareDifferenceAnalysis, delayMs);
}
