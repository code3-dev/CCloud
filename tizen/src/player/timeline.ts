import { clampPosition } from './format';

/**
 * Timeline scrubbing is deliberately separate from the fixed rewind/forward step.
 * The step scales with the runtime so a long movie still moves in useful jumps:
 * ~1/300 of the duration, clamped to 5–30 seconds.
 */
export const MIN_SCRUB_STEP_MS = 5000;
export const MAX_SCRUB_STEP_MS = 30000;
export const SCRUB_STEP_DIVISOR = 300;

export function scrubStepFor(durationMs: number): number {
  if (!(durationMs > 0)) return MIN_SCRUB_STEP_MS;
  const proportional = Math.round(durationMs / SCRUB_STEP_DIVISOR);
  return Math.min(MAX_SCRUB_STEP_MS, Math.max(MIN_SCRUB_STEP_MS, proportional));
}

/** Move a preview position without letting it leave [0, duration]. */
export function moveScrubTarget(target: number, direction: -1 | 1, durationMs: number): number {
  return clampPosition(target + direction * scrubStepFor(durationMs), durationMs);
}
