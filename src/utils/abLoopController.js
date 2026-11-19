export const MIN_AB_LOOP_SPAN_SEC = 0.1;
export const DEFAULT_AB_LOOP_COOLDOWN_MS = 250;

function toFiniteNonNegative(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return null;
  }
  return numeric;
}

function roundTime(value) {
  return Number(Math.max(0, value).toFixed(2));
}

/**
 * Pure, framework-agnostic controller for A-B practice loop state and async seek locking.
 *
 * Guarantees:
 * - Only one async `onSeekToTime` call may be in-flight at a time (`isSeeking` lock).
 * - In-flight lock is always released in `finally`, including when `onSeekToTime` rejects.
 * - Track changes, loop clear, disable, or manual seek bump a monotonic generation token so
 *   late resolutions from an older seek cannot corrupt new state or re-trigger on a new track.
 * - Enforces `0 <= loopA < loopB <= maxTime` (with `loopB - loopA >= MIN_AB_LOOP_SPAN_SEC`).
 */
export class ABLoopController {
  constructor(options = {}) {
    this.minSpanSec = Number(options.minSpanSec) > 0 ? Number(options.minSpanSec) : MIN_AB_LOOP_SPAN_SEC;
    this.cooldownMs = Number(options.cooldownMs) >= 0 ? Number(options.cooldownMs) : DEFAULT_AB_LOOP_COOLDOWN_MS;
    this.onSeekToTime = typeof options.onSeekToTime === 'function' ? options.onSeekToTime : null;
    this.onSeekError = typeof options.onSeekError === 'function' ? options.onSeekError : null;
    this.onStateChange = typeof options.onStateChange === 'function' ? options.onStateChange : null;

    this.scoreKey = options.scoreKey ?? '';
    this.loopA = null;
    this.loopB = null;
    this.enabled = false;

    this.generation = 0;
    this.nextSeekToken = 0;
    this.activeSeekToken = null;
    this.awaitingReentry = false;
    this.lastSeekCompletedAt = 0;
  }

  getState() {
    return {
      scoreKey: this.scoreKey,
      loopA: this.loopA,
      loopB: this.loopB,
      enabled: this.enabled,
      isSeeking: this.activeSeekToken !== null,
      generation: this.generation,
    };
  }

  emitState() {
    this.onStateChange?.(this.getState());
  }

  setCallbacks({ onSeekToTime, onSeekError, onStateChange } = {}) {
    if (onSeekToTime !== undefined) this.onSeekToTime = onSeekToTime;
    if (onSeekError !== undefined) this.onSeekError = onSeekError;
    if (onStateChange !== undefined) this.onStateChange = onStateChange;
  }

  isSeeking() {
    return this.activeSeekToken !== null;
  }

  invalidateInFlight(reason = 'reset') {
    this.generation += 1;
    this.activeSeekToken = null;
    this.awaitingReentry = false;
    if (reason === 'track-change' || reason === 'clear') {
      this.lastSeekCompletedAt = 0;
    }
  }

  resetForTrackChange(nextScoreKey) {
    const normalizedKey = String(nextScoreKey ?? '');
    if (normalizedKey === this.scoreKey) {
      return false;
    }
    this.scoreKey = normalizedKey;
    this.loopA = null;
    this.loopB = null;
    this.enabled = false;
    this.invalidateInFlight('track-change');
    this.emitState();
    return true;
  }

  clearLoop() {
    this.loopA = null;
    this.loopB = null;
    this.enabled = false;
    this.invalidateInFlight('clear');
    this.emitState();
  }

  setEnabled(nextEnabled) {
    const wantEnabled = Boolean(nextEnabled);
    if (wantEnabled && !this.hasValidBounds()) {
      return false;
    }
    this.enabled = wantEnabled;
    if (!wantEnabled) {
      this.invalidateInFlight('disable');
    } else {
      this.awaitingReentry = false;
    }
    this.emitState();
    return true;
  }

  toggleEnabled() {
    return this.setEnabled(!this.enabled);
  }

  hasValidBounds(maxTime = 0) {
    if (this.loopA === null || this.loopB === null) {
      return false;
    }
    if (this.loopA < 0 || this.loopB <= this.loopA + this.minSpanSec - 1e-6) {
      return false;
    }
    const safeMax = toFiniteNonNegative(maxTime);
    if (safeMax !== null && safeMax > 0 && this.loopB > safeMax + 0.001) {
      return false;
    }
    return true;
  }

  setLoopA(currentTime, maxTime = 0) {
    const safeTime = toFiniteNonNegative(currentTime) ?? 0;
    const safeMax = toFiniteNonNegative(maxTime) ?? 0;
    const upperBound = safeMax > this.minSpanSec ? Math.max(0, safeMax - this.minSpanSec) : safeTime;
    const nextA = roundTime(Math.min(safeTime, upperBound));

    this.loopA = nextA;
    if (this.loopB !== null && this.loopB < nextA + this.minSpanSec) {
      this.loopB = null;
      this.enabled = false;
      this.invalidateInFlight('bounds-change');
    }
    this.emitState();
    return this.getState();
  }

  setLoopB(currentTime, maxTime = 0) {
    const safeTime = toFiniteNonNegative(currentTime) ?? 0;
    const safeMax = toFiniteNonNegative(maxTime) ?? 0;
    const startA = this.loopA ?? 0;

    if (safeMax > 0 && startA + this.minSpanSec > safeMax) {
      return this.getState();
    }

    const desiredB = Math.max(startA + Math.max(this.minSpanSec, 0.5), safeTime);
    const clampedB = safeMax > 0 ? Math.min(desiredB, safeMax) : desiredB;
    const nextB = roundTime(clampedB);

    if (nextB < startA + this.minSpanSec) {
      return this.getState();
    }

    if (this.loopA === null) {
      this.loopA = 0;
    }
    this.loopB = nextB;
    this.enabled = true;
    this.awaitingReentry = false;
    this.emitState();
    return this.getState();
  }

  setBounds(loopA, loopB, maxTime = 0, { enable = true } = {}) {
    const safeA = toFiniteNonNegative(loopA);
    const safeB = toFiniteNonNegative(loopB);
    const safeMax = toFiniteNonNegative(maxTime) ?? 0;
    if (safeA === null || safeB === null) {
      return false;
    }
    const clampedB = safeMax > 0 ? Math.min(safeB, safeMax) : safeB;
    const roundedA = roundTime(safeA);
    const roundedB = roundTime(clampedB);
    if (roundedB < roundedA + this.minSpanSec) {
      return false;
    }
    this.loopA = roundedA;
    this.loopB = roundedB;
    this.enabled = Boolean(enable);
    this.awaitingReentry = false;
    this.emitState();
    return true;
  }

  syncMaxTime(maxTime) {
    const safeMax = toFiniteNonNegative(maxTime) ?? 0;
    if (safeMax <= 0) {
      return false;
    }

    if (this.loopA !== null && this.loopA >= safeMax - this.minSpanSec + 1e-6) {
      this.clearLoop();
      return true;
    }

    if (this.loopB !== null && this.loopB > safeMax + 0.001) {
      const clampedB = roundTime(safeMax);
      const startA = this.loopA ?? 0;
      if (clampedB >= startA + this.minSpanSec) {
        this.loopB = clampedB;
        this.emitState();
        return true;
      }
      this.clearLoop();
      return true;
    }

    return false;
  }

  notifyTransportStatus(status) {
    if (status !== 'playing') {
      if (this.activeSeekToken !== null) {
        this.invalidateInFlight('transport-paused');
        this.emitState();
      } else {
        this.awaitingReentry = false;
      }
    }
  }

  notifyManualSeek(targetTime) {
    this.invalidateInFlight('manual-seek');
    const safeTarget = toFiniteNonNegative(targetTime);
    if (safeTarget !== null && this.loopB !== null && safeTarget >= this.loopB) {
      // User intentionally scrubbed past B: wait until playback re-enters < B or loop is toggled
      this.awaitingReentry = true;
    }
    this.emitState();
  }

  evaluateTick({ currentTime, maxTime = 0, status, now }) {
    if (status !== 'playing') {
      this.notifyTransportStatus(status);
      return null;
    }

    if (!this.enabled || !this.hasValidBounds(maxTime)) {
      return null;
    }

    const safeTime = toFiniteNonNegative(currentTime);
    if (safeTime === null) {
      return null;
    }

    // Re-arm once playback has moved back inside the loop region (< loopB)
    if (safeTime < this.loopB) {
      this.awaitingReentry = false;
      return null;
    }

    // Primary re-entrancy lock: never fire overlapping async seeks
    if (this.activeSeekToken !== null) {
      return null;
    }

    // Avoid firing twice on stale React frames still reporting >= loopB right after a seek
    if (this.awaitingReentry) {
      return null;
    }

    const timestamp = Number.isFinite(Number(now))
      ? Number(now)
      : (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const effectiveCooldownMs = Math.min(
      this.cooldownMs,
      Math.max(40, Math.floor((this.loopB - this.loopA) * 500)),
    );
    if (this.lastSeekCompletedAt > 0 && (timestamp - this.lastSeekCompletedAt) < effectiveCooldownMs) {
      return null;
    }

    if (typeof this.onSeekToTime !== 'function') {
      return null;
    }

    const token = ++this.nextSeekToken;
    const seekGeneration = this.generation;
    const targetLoopA = this.loopA;

    this.activeSeekToken = token;
    this.awaitingReentry = true;
    this.emitState();

    let rawSeekResult;
    try {
      rawSeekResult = this.onSeekToTime(targetLoopA);
    } catch (syncError) {
      rawSeekResult = Promise.reject(syncError);
    }

    const seekPromise = Promise.resolve(rawSeekResult)
      .then(
        () => ({ ok: true, stale: this.generation !== seekGeneration }),
        (error) => {
          if (this.generation === seekGeneration) {
            this.onSeekError?.(error);
          }
          return { ok: false, stale: this.generation !== seekGeneration, error };
        },
      )
      .finally(() => {
        if (this.activeSeekToken === token) {
          this.activeSeekToken = null;
          if (this.generation === seekGeneration) {
            this.lastSeekCompletedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
          }
          this.emitState();
        }
      });

    return seekPromise;
  }
}
