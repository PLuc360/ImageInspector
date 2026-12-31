/**
 * Detection and display of the differences between compared images.
 */

const DIFF_ANALYSIS_MAX_DIMENSION_MIN = 2048;
const DIFF_ANALYSIS_MAX_DIMENSION_MAX = 8192;

/**
 * Returns the 2D canvas context for the primary diff overlay, creating it if necessary.
 *
 * @returns {CanvasRenderingContext2D | null} The primary diff overlay context, or null.
 */
function ensureCompareDiffOverlayContext() {
  if (!compareDiffOverlay) {
    return null;
  }

  if (!compareDiffOverlayCtx) {
    compareDiffOverlayCtx = compareDiffOverlay.getContext('2d');
  }

  return compareDiffOverlayCtx;
}

/**
 * Returns the 2D canvas context for the secondary diff overlay, creating it if necessary.
 *
 * @returns {CanvasRenderingContext2D | null} The secondary diff overlay context, or null.
 */
function ensureCompareDiffOverlaySecondaryContext() {
  if (!compareDiffOverlaySecondary) {
    return null;
  }

  if (!compareDiffOverlaySecondaryCtx) {
    compareDiffOverlaySecondaryCtx = compareDiffOverlaySecondary.getContext('2d');
  }

  return compareDiffOverlaySecondaryCtx;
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
 * Updates the diff navigation buttons (prev, next, all, auto-center, target) to reflect the
 * current diff regions and active index.
 */
function updateCompareDiffNavigationUi() {
  const regionCount = compareDiffRegions.length;
  const hasRegions = regionCount > 0;
  const sideBySideActive = isSideBySideCompareActive();
  const isShowingAllDifferences = compareDiffShowAllEnabled && hasRegions;

  if (compareDiffIndexLabel) {
    if (!hasRegions) {
      compareDiffIndexLabel.textContent = '0/0';
    } else if (isShowingAllDifferences) {
      compareDiffIndexLabel.textContent = `All (${String(regionCount)})`;
    } else {
      compareDiffIndexLabel.textContent = compareDiffCurrentIndex >= 0
        ? `${String(compareDiffCurrentIndex + 1)}/${String(regionCount)}`
        : '0/0';
    }
  }

  if (compareDiffPrevButton) {
    compareDiffPrevButton.disabled = !sideBySideActive || !hasRegions || isShowingAllDifferences || compareDiffCurrentIndex <= 0;
  }

  if (compareDiffNextButton) {
    compareDiffNextButton.disabled = !sideBySideActive || !hasRegions || isShowingAllDifferences || compareDiffCurrentIndex >= regionCount - 1;
  }

  if (compareDiffTargetButton) {
    const targetPresentation = getCompareDiffTargetPresentation(compareDiffOverlayTarget);
    compareDiffTargetButton.dataset.target = targetPresentation.label;
    compareDiffTargetButton.setAttribute('title', targetPresentation.title);
    compareDiffTargetButton.setAttribute('aria-label', targetPresentation.title);
    compareDiffTargetButton.disabled = !sideBySideActive;

    const iconElement = compareDiffTargetButton.querySelector('.icon');
    if (iconElement) {
      iconElement.innerHTML = targetPresentation.iconSvg;
    }
  }

  if (compareDiffAllButton) {
    compareDiffAllButton.disabled = !sideBySideActive || !hasRegions;
    compareDiffAllButton?.classList.toggle('is-active', isShowingAllDifferences);
    compareDiffAllButton.setAttribute('aria-pressed', isShowingAllDifferences ? 'true' : 'false');
    compareDiffAllButton.setAttribute('title', isShowingAllDifferences ? 'Show selected difference only' : 'Show all differences');
    compareDiffAllButton.setAttribute('aria-label', isShowingAllDifferences ? 'Show selected difference only' : 'Show all differences');
  }

  if (compareDiffAutoCenterButton) {
    compareDiffAutoCenterButton.disabled = !sideBySideActive || !hasRegions;
    compareDiffAutoCenterButton?.classList.toggle('is-active', compareDiffAutoCenterEnabled);
    compareDiffAutoCenterButton.setAttribute('aria-pressed', compareDiffAutoCenterEnabled ? 'true' : 'false');
  }
}

/**
 * Scrolls the preview so that the currently active diff region is centered in the viewport.
 */
function centerPreviewOnActiveDifference() {
  if (!preview || compareDiffCurrentIndex < 0 || compareDiffCurrentIndex >= compareDiffRegions.length) {
    return;
  }

  const activeRegion = compareDiffRegions[compareDiffCurrentIndex];
  const targetImage = compareDiffOverlayTarget === 'right' ? compareImage : image;
  if (!targetImage) {
    return;
  }

  const targetRect = targetImage.getBoundingClientRect();
  const previewRect = preview.getBoundingClientRect();
  if (targetRect.width <= 0 || targetRect.height <= 0 || previewRect.width <= 0 || previewRect.height <= 0) {
    return;
  }

  const targetCenterX = targetRect.left + ((activeRegion.minXRatio + activeRegion.maxXRatio) / 2) * targetRect.width;
  const targetCenterY = targetRect.top + ((activeRegion.minYRatio + activeRegion.maxYRatio) / 2) * targetRect.height;
  const viewportCenterX = previewRect.left + preview.clientWidth / 2;
  const viewportCenterY = previewRect.top + preview.clientHeight / 2;

  preview.scrollLeft += targetCenterX - viewportCenterX;
  preview.scrollTop += targetCenterY - viewportCenterY;
}

/**
 * Scrolls the preview to the active diff region when auto-center is enabled.
 */
function centerPreviewOnActiveDifferenceIfEnabled() {
  if (!compareDiffAutoCenterEnabled || !isSideBySideCompareActive()) {
    return;
  }

  requestAnimationFrame(() => {
    centerPreviewOnActiveDifference();
    renderCompareDifferenceOverlay();
  });
}

/**
 * Draws a single diff region rectangle with a numbered label on a canvas overlay.
 *
 * @param {HTMLCanvasElement} overlayElement The target overlay canvas.
 * @param {CanvasRenderingContext2D} overlayContext The 2D context of the overlay.
 * @param {HTMLImageElement} targetImage The image element the overlay is positioned over.
 * @param {{ minXRatio: number, minYRatio: number, maxXRatio: number, maxYRatio: number }} region
 *   Normalized region bounds (0–1).
 * @param {number} regionIndex Zero-based index used for the 'D#' label.
 * @param {{ clearCanvas?: boolean, isActiveRegion?: boolean }} [options] Drawing options.
 */
function drawCompareDifferenceRegionOnOverlay(overlayElement, overlayContext, targetImage, region, regionIndex, options = {}) {
  const targetRect = targetImage.getBoundingClientRect();
  const previewRect = previewContainer?.getBoundingClientRect();
  const renderedWidth = Math.round(targetRect.width);
  const renderedHeight = Math.round(targetRect.height);
  const clearCanvas = options.clearCanvas ?? true;
  const isActiveRegion = options.isActiveRegion ?? false;

  if (renderedWidth <= 0 || renderedHeight <= 0) {
    overlayContext.clearRect(0, 0, overlayElement.width, overlayElement.height);
    overlayElement?.classList.add('is-hidden');
    return;
  }

  if (!previewRect) {
    overlayContext.clearRect(0, 0, overlayElement.width, overlayElement.height);
    overlayElement?.classList.add('is-hidden');
    return;
  }

  overlayElement.style.left = `${String(Math.round(targetRect.left - previewRect.left))}px`;
  overlayElement.style.top = `${String(Math.round(targetRect.top - previewRect.top))}px`;
  overlayElement?.classList.remove('is-hidden');

  const shouldResetCanvasDimensions = clearCanvas
    || overlayElement.width !== renderedWidth
    || overlayElement.height !== renderedHeight;

  if (shouldResetCanvasDimensions) {
    overlayElement.width = renderedWidth;
    overlayElement.height = renderedHeight;
    overlayElement.style.width = `${String(renderedWidth)}px`;
    overlayElement.style.height = `${String(renderedHeight)}px`;
  }

  if (clearCanvas || shouldResetCanvasDimensions) {
    overlayContext.clearRect(0, 0, renderedWidth, renderedHeight);
  }

  overlayContext.lineJoin = 'round';
  overlayContext.font = '600 11px var(--vscode-font-family)';
  overlayContext.textBaseline = 'top';

  const x = Math.round(region.minXRatio * renderedWidth);
  const y = Math.round(region.minYRatio * renderedHeight);
  const width = Math.max(2, Math.round((region.maxXRatio - region.minXRatio) * renderedWidth));
  const height = Math.max(2, Math.round((region.maxYRatio - region.minYRatio) * renderedHeight));

  overlayContext.strokeStyle = isActiveRegion ? 'rgba(255, 74, 87, 0.98)' : 'rgba(255, 130, 142, 0.9)';
  overlayContext.lineWidth = isActiveRegion ? 2 : 1.5;
  overlayContext.strokeRect(x, y, width, height);

  const label = `D${String(regionIndex + 1)}`;
  const labelWidth = overlayContext.measureText(label).width + 8;
  const labelHeight = 16;
  const labelX = x;
  const labelY = Math.max(0, y - labelHeight);

  overlayContext.fillStyle = isActiveRegion ? 'rgba(255, 74, 87, 0.95)' : 'rgba(255, 130, 142, 0.9)';
  overlayContext.fillRect(labelX, labelY, labelWidth, labelHeight);
  overlayContext.fillStyle = '#ffffff';
  overlayContext.fillText(label, labelX + 4, labelY + 2);
}

/**
 * Clears the diff overlay canvases. Optionally resets the stored regions and current index.
 *
 * @param {boolean} [clearRegions=false] When true, resets regions and index.
 */
function clearCompareDifferenceOverlay(clearRegions = false) {
  if (clearRegions) {
    compareDiffRegions = [];
    compareDiffCurrentIndex = -1;
    compareDiffShowAllEnabled = false;
  }

  const primaryOverlayContext = ensureCompareDiffOverlayContext();
  if (compareDiffOverlay && primaryOverlayContext) {
    primaryOverlayContext.clearRect(0, 0, compareDiffOverlay.width, compareDiffOverlay.height);
    compareDiffOverlay?.classList.add('is-hidden');
  }

  const secondaryOverlayContext = ensureCompareDiffOverlaySecondaryContext();
  if (compareDiffOverlaySecondary && secondaryOverlayContext) {
    secondaryOverlayContext.clearRect(0, 0, compareDiffOverlaySecondary.width, compareDiffOverlaySecondary.height);
    compareDiffOverlaySecondary?.classList.add('is-hidden');
  }

  updateCompareDiffNavigationUi();
}

/**
 * Redraws the diff overlay canvases to reflect the current regions and active index.
 */
function renderCompareDifferenceOverlay() {
  if (!image || !compareImage || !isSideBySideCompareActive()) {
    clearCompareDifferenceOverlay(false);
    return;
  }

  const hasRegions = compareDiffRegions.length > 0;
  const showAllRegions = compareDiffShowAllEnabled && hasRegions;
  const activeRegion = compareDiffCurrentIndex >= 0
    ? compareDiffRegions[compareDiffCurrentIndex]
    : undefined;

  if (!showAllRegions && !activeRegion) {
    clearCompareDifferenceOverlay(false);
    return;
  }

  const regionsToRender = showAllRegions ? compareDiffRegions : [activeRegion];

  const primaryOverlayContext = ensureCompareDiffOverlayContext();
  if (compareDiffOverlay && primaryOverlayContext) {
    if (compareDiffOverlayTarget === 'left' || compareDiffOverlayTarget === 'both') {
      for (let regionIndex = 0; regionIndex < regionsToRender.length; regionIndex += 1) {
        const region = regionsToRender[regionIndex];
        if (!region) {
          continue;
        }

        const absoluteRegionIndex = showAllRegions ? regionIndex : compareDiffCurrentIndex;
        drawCompareDifferenceRegionOnOverlay(
          compareDiffOverlay,
          primaryOverlayContext,
          image,
          region,
          absoluteRegionIndex,
          {
            clearCanvas: regionIndex === 0,
            isActiveRegion: absoluteRegionIndex === compareDiffCurrentIndex
          }
        );
      }
    } else {
      primaryOverlayContext.clearRect(0, 0, compareDiffOverlay.width, compareDiffOverlay.height);
      compareDiffOverlay?.classList.add('is-hidden');
    }
  }

  const secondaryOverlayContext = ensureCompareDiffOverlaySecondaryContext();
  if (compareDiffOverlaySecondary && secondaryOverlayContext) {
    if (compareDiffOverlayTarget === 'right' || compareDiffOverlayTarget === 'both') {
      for (let regionIndex = 0; regionIndex < regionsToRender.length; regionIndex += 1) {
        const region = regionsToRender[regionIndex];
        if (!region) {
          continue;
        }

        const absoluteRegionIndex = showAllRegions ? regionIndex : compareDiffCurrentIndex;
        drawCompareDifferenceRegionOnOverlay(
          compareDiffOverlaySecondary,
          secondaryOverlayContext,
          compareImage,
          region,
          absoluteRegionIndex,
          {
            clearCanvas: regionIndex === 0,
            isActiveRegion: absoluteRegionIndex === compareDiffCurrentIndex
          }
        );
      }
    } else {
      secondaryOverlayContext.clearRect(0, 0, compareDiffOverlaySecondary.width, compareDiffOverlaySecondary.height);
      compareDiffOverlaySecondary?.classList.add('is-hidden');
    }
  }

  updateCompareDiffNavigationUi();
}

/**
 * Compares the pixels of two images and groups the differences into regions.
 *
 * This function runs in a worker built from its source code, so it must not use anything outside its body.
 *
 * @param {{ basePixels: Uint8ClampedArray, comparePixels: Uint8ClampedArray, analysisWidth: number, analysisHeight: number, scale: number, sensitivityRatio: number }} input
 *   RGBA pixels, their dimensions, their scale relative to the original image and the sensitivity in [0, 1].
 * @returns {object[]} Regions sorted by decreasing size, with bounds relative to the image dimensions.
 */
function findDifferenceRegions({ basePixels, comparePixels, analysisWidth, analysisHeight, scale, sensitivityRatio }) {
  const DIFF_PIXEL_THRESHOLD_MIN = 0.08;
  const DIFF_PIXEL_THRESHOLD_MAX = 20;
  const DIFF_REGION_MIN_PIXELS = 2;
  const DIFF_REGION_MAX_ITEMS_MIN = 48;
  const DIFF_REGION_MAX_ITEMS_MAX = 2000;
  const DIFF_REGION_MERGE_GAP_PX_MIN = 0;
  const DIFF_REGION_MERGE_GAP_PX_MAX = 6;
  const pixelCount = analysisWidth * analysisHeight;
  const diffMask = new Uint8Array(pixelCount);
  const diffStrength = new Float32Array(pixelCount);

  const sensitivityCurve = (1 - sensitivityRatio) ** 2;
  const defaultPixelThreshold = DIFF_PIXEL_THRESHOLD_MIN
    + sensitivityCurve * (DIFF_PIXEL_THRESHOLD_MAX - DIFF_PIXEL_THRESHOLD_MIN);

  let changedPixels = 0;
  let activePixelThreshold = defaultPixelThreshold;

  /**
   * Rebuilds the binary diff mask for the current threshold and updates the changed-pixel count.
   *
   * @param {number} pixelThreshold Minimum weighted pixel delta required to mark a pixel as changed.
   */
  const fillDiffMask = (pixelThreshold) => {
    changedPixels = 0;

    for (let index = 0; index < pixelCount; index += 1) {
      const pixelOffset = index * 4;
      const deltaRed = Math.abs(basePixels[pixelOffset] - comparePixels[pixelOffset]);
      const deltaGreen = Math.abs(basePixels[pixelOffset + 1] - comparePixels[pixelOffset + 1]);
      const deltaBlue = Math.abs(basePixels[pixelOffset + 2] - comparePixels[pixelOffset + 2]);
      const deltaAlpha = Math.abs(basePixels[pixelOffset + 3] - comparePixels[pixelOffset + 3]);
      const colorDelta = (deltaRed + deltaGreen + deltaBlue) / 3;
      const weightedDelta = colorDelta * 0.85 + deltaAlpha * 0.15;

      if (weightedDelta >= pixelThreshold) {
        diffMask[index] = 1;
        diffStrength[index] = weightedDelta;
        changedPixels += 1;
      } else {
        diffMask[index] = 0;
        diffStrength[index] = 0;
      }
    }
  };

  fillDiffMask(activePixelThreshold);

  if (changedPixels === 0) {
    activePixelThreshold = Math.max(DIFF_PIXEL_THRESHOLD_MIN, defaultPixelThreshold * 0.7);
    fillDiffMask(activePixelThreshold);
  }

  if (changedPixels === 0) {
    return [];
  }

  const sensitivityAdjustedMinPixels = Math.max(
    1,
    Math.ceil(DIFF_REGION_MIN_PIXELS * (1 - 0.75 * sensitivityRatio))
  );
  const minimumRegionPixels = Math.max(1, Math.round(sensitivityAdjustedMinPixels * scale * scale));

  const visited = new Uint8Array(pixelCount);
  const queue = new Int32Array(pixelCount);
  const regions = [];

  for (let rootIndex = 0; rootIndex < pixelCount; rootIndex += 1) {
    if (diffMask[rootIndex] === 0 || visited[rootIndex] === 1) {
      continue;
    }

    let queueStart = 0;
    let queueEnd = 0;
    queue[queueEnd] = rootIndex;
    queueEnd += 1;
    visited[rootIndex] = 1;

    let regionPixels = 0;
    let minX = analysisWidth;
    let minY = analysisHeight;
    let maxX = 0;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;
    let regionStrength = 0;

    while (queueStart < queueEnd) {
      const currentIndex = queue[queueStart];
      queueStart += 1;
      const x = currentIndex % analysisWidth;

      regionPixels += 1;
      sumX += x;
      sumY += Math.floor(currentIndex / analysisWidth);
      regionStrength += diffStrength[currentIndex];
      minX = Math.min(minX, x);
      minY = Math.min(minY, Math.floor(currentIndex / analysisWidth));
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, Math.floor(currentIndex / analysisWidth));

      const leftNeighbor = currentIndex - 1;
      const rightNeighbor = currentIndex + 1;
      const topNeighbor = currentIndex - analysisWidth;
      const bottomNeighbor = currentIndex + analysisWidth;

      if (x > 0 && diffMask[leftNeighbor] === 1 && visited[leftNeighbor] === 0) {
        visited[leftNeighbor] = 1;
        queue[queueEnd] = leftNeighbor;
        queueEnd += 1;
      }

      if (x < analysisWidth - 1 && diffMask[rightNeighbor] === 1 && visited[rightNeighbor] === 0) {
        visited[rightNeighbor] = 1;
        queue[queueEnd] = rightNeighbor;
        queueEnd += 1;
      }

      if (topNeighbor >= 0 && diffMask[topNeighbor] === 1 && visited[topNeighbor] === 0) {
        visited[topNeighbor] = 1;
        queue[queueEnd] = topNeighbor;
        queueEnd += 1;
      }

      if (bottomNeighbor < pixelCount && diffMask[bottomNeighbor] === 1 && visited[bottomNeighbor] === 0) {
        visited[bottomNeighbor] = 1;
        queue[queueEnd] = bottomNeighbor;
        queueEnd += 1;
      }
    }

    if (regionPixels < minimumRegionPixels) {
      continue;
    }

    regions.push({
      pixelCount: regionPixels,
      meanStrength: regionStrength / regionPixels,
      minXRatio: minX / analysisWidth,
      minYRatio: minY / analysisHeight,
      maxXRatio: (maxX + 1) / analysisWidth,
      maxYRatio: (maxY + 1) / analysisHeight
    });
  }

  const sortedRegions = regions
    .sort((leftRegion, rightRegion) => rightRegion.pixelCount - leftRegion.pixelCount);

  const containmentTolerance = 1 / Math.max(analysisWidth, analysisHeight);
  const filteredRegions = [];

  for (const candidateRegion of sortedRegions) {
    const isContainedInExistingRegion = filteredRegions.some((keptRegion) => {
      return (
        candidateRegion.minXRatio >= keptRegion.minXRatio - containmentTolerance
        && candidateRegion.minYRatio >= keptRegion.minYRatio - containmentTolerance
        && candidateRegion.maxXRatio <= keptRegion.maxXRatio + containmentTolerance
        && candidateRegion.maxYRatio <= keptRegion.maxYRatio + containmentTolerance
      );
    });

    if (isContainedInExistingRegion) {
      continue;
    }

    filteredRegions.push(candidateRegion);
  }

  const mergeGapPixels = DIFF_REGION_MERGE_GAP_PX_MAX
    - sensitivityRatio * (DIFF_REGION_MERGE_GAP_PX_MAX - DIFF_REGION_MERGE_GAP_PX_MIN);
  const mergeGapXRatio = mergeGapPixels / analysisWidth;
  const mergeGapYRatio = mergeGapPixels / analysisHeight;
  const mergedRegions = filteredRegions.map((region) => ({ ...region }));

  let didMerge = true;
  while (didMerge) {
    didMerge = false;

    for (let leftIndex = 0; leftIndex < mergedRegions.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < mergedRegions.length; rightIndex += 1) {
        const leftRegion = mergedRegions[leftIndex];
        const rightRegion = mergedRegions[rightIndex];

        const overlapsOrNearHorizontally = leftRegion.minXRatio <= rightRegion.maxXRatio + mergeGapXRatio
          && leftRegion.maxXRatio >= rightRegion.minXRatio - mergeGapXRatio;
        const overlapsOrNearVertically = leftRegion.minYRatio <= rightRegion.maxYRatio + mergeGapYRatio
          && leftRegion.maxYRatio >= rightRegion.minYRatio - mergeGapYRatio;

        if (!overlapsOrNearHorizontally || !overlapsOrNearVertically) {
          continue;
        }

        const mergedPixelCount = leftRegion.pixelCount + rightRegion.pixelCount;
        const mergedMeanStrength = mergedPixelCount > 0
          ? ((leftRegion.meanStrength * leftRegion.pixelCount) + (rightRegion.meanStrength * rightRegion.pixelCount)) / mergedPixelCount
          : leftRegion.meanStrength;

        mergedRegions[leftIndex] = {
          pixelCount: mergedPixelCount,
          meanStrength: mergedMeanStrength,
          minXRatio: Math.min(leftRegion.minXRatio, rightRegion.minXRatio),
          minYRatio: Math.min(leftRegion.minYRatio, rightRegion.minYRatio),
          maxXRatio: Math.max(leftRegion.maxXRatio, rightRegion.maxXRatio),
          maxYRatio: Math.max(leftRegion.maxYRatio, rightRegion.maxYRatio)
        };

        mergedRegions.splice(rightIndex, 1);
        didMerge = true;
        break;
      }

      if (didMerge) {
        break;
      }
    }
  }

  const maxRegionItems = Math.round(
    DIFF_REGION_MAX_ITEMS_MIN
    + sensitivityRatio * (DIFF_REGION_MAX_ITEMS_MAX - DIFF_REGION_MAX_ITEMS_MIN)
  );

  return mergedRegions
    .sort((leftRegion, rightRegion) => rightRegion.pixelCount - leftRegion.pixelCount)
    .slice(0, maxRegionItems);
}

/**
 * Reads the pixels of both images, scaled down to the resolution used by the analysis.
 *
 * @returns {object | null} Input of `findDifferenceRegions`, or null when the images cannot be compared.
 */
function readComparedPixels() {
  const width = image?.naturalWidth ?? 0;
  const height = image?.naturalHeight ?? 0;
  if (width <= 0 || height <= 0 || compareImage?.naturalWidth !== width || compareImage.naturalHeight !== height) {
    return null;
  }

  const sensitivityRatio = clamp(compareDiffSensitivity, 1, 100) / 100;
  const maxDimension = Math.round(
    DIFF_ANALYSIS_MAX_DIMENSION_MIN
    + (sensitivityRatio ** 2) * (DIFF_ANALYSIS_MAX_DIMENSION_MAX - DIFF_ANALYSIS_MAX_DIMENSION_MIN)
  );
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const analysisWidth = Math.max(1, Math.round(width * scale));
  const analysisHeight = Math.max(1, Math.round(height * scale));

  const [basePixels, comparePixels] = [image, compareImage].map((sourceImage) => {
    const canvas = document.createElement('canvas');
    canvas.width = analysisWidth;
    canvas.height = analysisHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      return null;
    }

    // Keep nearest-neighbor sampling to preserve tiny per-pixel differences when downscaling.
    context.imageSmoothingEnabled = false;
    context.drawImage(sourceImage, 0, 0, analysisWidth, analysisHeight);
    return context.getImageData(0, 0, analysisWidth, analysisHeight).data;
  });

  return basePixels && comparePixels
    ? { basePixels, comparePixels, analysisWidth, analysisHeight, scale, sensitivityRatio }
    : null;
}

/**
 * Stops the worker of the current analysis, if any.
 */
function stopCompareDifferenceWorker() {
  compareDiffWorker?.terminate();
  compareDiffWorker = null;
}

/**
 * Displays the regions found by an analysis, keeping the selected position when possible.
 *
 * @param {object[]} regions Regions returned by `findDifferenceRegions`.
 */
function applyCompareDifferenceRegions(regions) {
  compareDiffRegions = regions;
  compareDiffCurrentIndex = regions.length > 0 ? clamp(compareDiffCurrentIndex, 0, regions.length - 1) : -1;
  renderCompareDifferenceOverlay();
}

/**
 * Analyzes the loaded images in a worker, so the interface stays responsive.
 */
function runCompareDifferenceAnalysis() {
  const input = readComparedPixels();
  if (!input) {
    clearCompareDifferenceOverlay(true);
    return;
  }

  const workerSource = `${findDifferenceRegions.toString()}
    self.onmessage = (event) => self.postMessage(findDifferenceRegions(event.data));`;
  const workerUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
  const worker = new Worker(workerUrl);
  URL.revokeObjectURL(workerUrl);
  compareDiffWorker = worker;

  worker.addEventListener('message', (event) => {
    if (worker === compareDiffWorker) {
      stopCompareDifferenceWorker();
      applyCompareDifferenceRegions(event.data);
    }
  });
  worker.addEventListener('error', () => {
    if (worker === compareDiffWorker) {
      stopCompareDifferenceWorker();
      clearCompareDifferenceOverlay(true);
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
  clearCompareDifferenceOverlay(false);
  compareDiffTimeoutId = window.setTimeout(runCompareDifferenceAnalysis, delayMs);
}
