/**
 * Value parsing and generic control bindings.
 */

/**
 * Parses a value to a floating-point number clamped within [min, max].
 *
 * @param {*} value Candidate value to parse.
 * @param {number} min Minimum allowed value.
 * @param {number} max Maximum allowed value.
 * @param {number} fallbackValue Value returned when parsing fails.
 * @returns {number} Clamped numeric value.
 */
function toClampedNumber(value, min, max, fallbackValue) {
  const numericValue = Number.parseFloat(String(value));
  if (!Number.isFinite(numericValue)) {
    return fallbackValue;
  }

  return clamp(numericValue, min, max);
}

/**
 * Parses a value to an integer clamped within [min, max].
 *
 * @param {*} value Candidate value to parse.
 * @param {number} min Minimum allowed value.
 * @param {number} max Maximum allowed value.
 * @param {number} fallbackValue Value returned when parsing fails.
 * @returns {number} Clamped integer value.
 */
function toClampedInteger(value, min, max, fallbackValue) {
  return Math.round(toClampedNumber(value, min, max, fallbackValue));
}

/**
 * Converts a generic runtime value to a boolean flag.
 *
 * @param value Candidate value.
 * @param fallbackValue Fallback value when parsing fails.
 * @returns Parsed boolean flag.
 */
function toBooleanFlag(value, fallbackValue = false) {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const normalizedValue = value.trim().toLowerCase();
    if (normalizedValue === 'true') {
      return true;
    }

    if (normalizedValue === 'false') {
      return false;
    }
  }

  return fallbackValue;
}

/**
 * Indicates whether gallery navigation shortcuts should be ignored for the current target.
 *
 * @param {EventTarget | null} target Event target.
 * @returns {boolean} True when shortcuts should be ignored.
 */
function shouldIgnoreGalleryNavigationTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return target.isContentEditable
    || target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement;
}

/**
 * Calls preventDefault and stopPropagation on the given event.
 *
 * @param {Event} event The DOM event to stop.
 */
function stopEvent(event) {
  event.preventDefault();
  event.stopPropagation();
}

/**
 * Attaches a click event listener to a button that stops the event and runs an action.
 *
 * @param {Element | null | undefined} button Button element to bind.
 * @param {() => void} action Callback invoked on click.
 */
function bindClickAction(button, action) {
  button?.addEventListener('click', (event) => {
    stopEvent(event);
    action();
  });
}

/**
 * Triggers the click-halo CSS animation on a toolbar button.
 *
 * @param {Element | null | undefined} button The button element to animate.
 */
function showToolbarClickHalo(button) {
  if (!button || !button.classList) {
    return;
  }

  button.classList.remove('click-halo');
  // Force a reflow so the animation restarts on repeated clicks.
  void button.offsetWidth;
  button.classList.add('click-halo');
}

/**
 * Binds a button so that a single click triggers an action and holding the button
 * down continues repeating the action after a short delay.
 *
 * @param {Element | null | undefined} button Button element to bind.
 * @param {() => void} action Callback invoked on each press/repeat.
 */
function bindPressAndHoldAction(button, action) {
  if (!button) {
    return;
  }

  let repeatTimeoutId = null;
  let repeatIntervalId = null;
  let activePointerId = null;
  let hasRepeated = false;

  /**
   * Clears the pending hold-delay and repeat-interval timers for the current button press.
   */
  const clearRepeatTimers = () => {
    if (repeatTimeoutId !== null) {
      clearTimeout(repeatTimeoutId);
      repeatTimeoutId = null;
    }

    if (repeatIntervalId !== null) {
      clearInterval(repeatIntervalId);
      repeatIntervalId = null;
    }
  };

  /**
   * Ends the current press-and-hold interaction and releases pointer capture when needed.
   *
   * @param {number | null} pointerId Pointer being released, or null when ending unconditionally.
   */
  const endPress = (pointerId) => {
    if (activePointerId !== null && pointerId !== null && activePointerId !== pointerId) {
      return;
    }

    if (activePointerId !== null && button.hasPointerCapture(activePointerId)) {
      button.releasePointerCapture(activePointerId);
    }

    activePointerId = null;
    clearRepeatTimers();
  };

  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) {
      return;
    }

    stopEvent(event);
    hasRepeated = false;
    activePointerId = event.pointerId;
    button.setPointerCapture(event.pointerId);
    clearRepeatTimers();

    repeatTimeoutId = window.setTimeout(() => {
      hasRepeated = true;
      action();
      repeatIntervalId = window.setInterval(() => {
        action();
      }, HOLD_REPEAT_INTERVAL_MS);
    }, HOLD_REPEAT_DELAY_MS);
  });

  button.addEventListener('pointerup', (event) => {
    endPress(event.pointerId);
  });

  button.addEventListener('pointercancel', (event) => {
    endPress(event.pointerId);
  });

  button.addEventListener('lostpointercapture', () => {
    endPress(null);
  });

  button.addEventListener('pointerleave', () => {
    if (activePointerId === null) {
      clearRepeatTimers();
    }
  });

  button.addEventListener('click', (event) => {
    stopEvent(event);
    if (!hasRepeated) {
      action();
    }
    hasRepeated = false;
  });
}

/**
 * Clamps a value within the inclusive [min, max] range.
 *
 * @param {number} value Value to clamp.
 * @param {number} min Lower bound.
 * @param {number} max Upper bound.
 * @returns {number} Clamped value.
 */
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
