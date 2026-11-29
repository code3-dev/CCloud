export const SPEEDS = [1, 2, 4, 8] as const;

export function clampPosition(position: number, duration: number): number {
  if (!Number.isFinite(position) || position < 0) return 0;
  if (duration > 0 && position > duration) return duration;
  return position;
}

export function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const totalSeconds = Math.floor(ms / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return `${hours}:${mm}:${ss}`;
  return `${minutes}:${ss}`;
}

export function nextSpeed(current: number): number {
  const index = SPEEDS.indexOf(current as (typeof SPEEDS)[number]);
  if (index < 0) return SPEEDS[0];
  return SPEEDS[(index + 1) % SPEEDS.length];
}

export function speedLabel(speed: number): string {
  return speed === 1 ? 'Normal' : `${speed}×`;
}

/** 85% watched (or ended) counts as complete for progress and watched marks. */
export function isEffectivelyComplete(position: number, duration: number): boolean {
  if (!duration || duration <= 0) return false;
  return position / duration >= 0.85;
}
