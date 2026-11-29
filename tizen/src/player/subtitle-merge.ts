import type { SubtitleCue } from './ass-to-srt';

/**
 * Keeps the controller's cue list sorted and deduplicated while the adaptive scanner hands over
 * batches. Forward scans append; a backward seek falls back to a linear merge. The cue lookup in
 * `cueAt` requires the array to stay sorted by start time.
 */
export function mergeCues(existing: SubtitleCue[], incoming: SubtitleCue[]): SubtitleCue[] {
  if (!incoming.length) return existing;
  const sorted = incoming.slice().sort((a, b) => a.start - b.start || a.end - b.end);

  if (!existing.length) {
    const out: SubtitleCue[] = [];
    for (const cue of sorted) appendUnique(out, cue);
    return out;
  }

  const lastExisting = existing[existing.length - 1];
  if (sorted[0].start >= lastExisting.start) {
    // The usual case: the scanner is moving forward. Append without copying the whole list.
    const out = existing.slice();
    for (const cue of sorted) appendUnique(out, cue);
    return out;
  }

  const out: SubtitleCue[] = [];
  let left = 0;
  let right = 0;
  while (left < existing.length || right < sorted.length) {
    const a = left < existing.length ? existing[left] : null;
    const b = right < sorted.length ? sorted[right] : null;
    let next: SubtitleCue;
    if (!b || (a && (a.start < b.start || (a.start === b.start && a.end <= b.end)))) {
      next = a as SubtitleCue;
      left += 1;
    } else {
      next = b;
      right += 1;
    }
    appendUnique(out, next);
  }
  return out;
}

function appendUnique(out: SubtitleCue[], cue: SubtitleCue): void {
  if (!cue || !cue.text) return;
  const last = out[out.length - 1];
  if (last && last.start === cue.start && last.end === cue.end && last.text === cue.text) return;
  out.push(cue);
}
