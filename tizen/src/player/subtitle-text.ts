/**
 * AVPlay subtitle cue handling.
 *
 * The TV calls `onsubtitlechange(duration, text, data3, data4)`. `text` is a cue blob that carries
 * HTML-ish markup, ASS override blocks, `\r` separators and a NUL terminator, and the remaining
 * arguments are numeric metadata. Picking "the last string argument" therefore yields the numeric
 * track type - the reason the overlay once showed a bare "0" instead of the cue.
 */

/** Extracts the cue text from the raw `onsubtitlechange` argument list. */
export function extractCueText(args: unknown[]): string {
  const strings = args.filter((value): value is string => typeof value === 'string');
  const preferred = typeof args[1] === 'string' ? (args[1] as string) : '';
  let best = '';
  for (const candidate of [preferred, ...strings]) {
    if (!candidate) continue;
    if (/^[0-9]+$/.test(candidate.trim())) continue;
    if (candidate.length > best.length) best = candidate;
  }
  return best;
}

/** Turns a raw cue blob into plain text that the overlay can render line by line. */
export function cleanCueText(raw: string): string {
  const text = raw
    .replace(/\u0000/g, '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]{1,60}>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\r\n?/g, '\n');
  return text
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
