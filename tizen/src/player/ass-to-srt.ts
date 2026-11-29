/**
 * Pure TypeScript ASS/SSA → SRT conversion.
 *
 * The TV's AVPlay player cannot see ASS/SSA subtitle tracks that are muxed into an MKV, so the
 * app reads the stream itself and needs a dependency-free way to turn those dialogue events into
 * plain timed text. This module is deliberately free of DOM/Tizen access so it can be unit-tested
 * in Node and reused anywhere.
 *
 * Reference: Matroska stores ASS packets's text field using the ASS event syntax, and the
 * `[Events]` section declares its column order with `Format:`. A naive `split(',')` destroys
 * dialogue that contains commas, so the parser always splits only the declared number of fields.
 */

export interface SubtitleCue {
  /** Milliseconds from the start of the video. */
  start: number;
  /** Milliseconds from the start of the video. */
  end: number;
  /** Plain text, lines separated by `\n`. */
  text: string;
}

const DEFAULT_EVENT_FORMAT = [
  'layer',
  'start',
  'end',
  'style',
  'name',
  'marginl',
  'marginr',
  'marginv',
  'effect',
  'text',
];

/** ASS timestamp: `H:MM:SS.cc` (centiseconds). Also tolerates 1–3 fractional digits. */
export function parseAssTime(value: string): number | null {
  const match = /^\s*(\d{1,3}):(\d{1,2}):(\d{1,2})[.,](\d{1,3})\s*$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  if (minutes > 59 || seconds > 59) return null;
  const fraction = match[4];
  // 2 digits = centiseconds, 3 digits = milliseconds, 1 digit = tenths of a second.
  const millis =
    fraction.length === 1
      ? Number(fraction) * 100
      : fraction.length === 2
        ? Number(fraction) * 10
        : Number(fraction);
  const total = ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
  return Number.isFinite(total) ? total : null;
}

/** ASS timestamp: `H:MM:SS.cc` (centiseconds). */
export function formatAssTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms / 10) * 10);
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const centis = Math.floor((safe % 1000) / 10);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(centis)}`;
}

/** SRT timestamp: `HH:MM:SS,mmm` (hours are not limited to two digits). */
export function formatSrtTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  const pad = (value: number, length = 2): string => String(value).padStart(length, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

/**
 * Removes ASS override blocks, drawing commands and escape sequences.
 * Styling is intentionally dropped: the app draws plain text using the user's subtitle settings.
 */
export function stripAssText(input: string): string {
  let output = '';
  let index = 0;
  let drawing = 0;

  while (index < input.length) {
    const char = input[index];
    if (char === '{') {
      const close = input.indexOf('}', index + 1);
      if (close < 0) break; // Malformed trailing override; drop the remainder.
      const tags = input.slice(index + 1, close);
      const drawOn = /\\p\s*([1-9]\d*)/i.exec(tags);
      if (drawOn) {
        drawing = Number(drawOn[1]);
      } else if (/\\p\s*0/i.test(tags)) {
        drawing = 0;
      }
      index = close + 1;
      continue;
    }
    if (drawing > 0) {
      index += 1;
      continue;
    }
    if (char === '\\' && index + 1 < input.length) {
      const escape = input[index + 1];
      if (escape === 'N' || escape === 'n') {
        output += '\n';
        index += 2;
        continue;
      }
      if (escape === 'h') {
        output += ' ';
        index += 2;
        continue;
      }
      // Unknown escape: keep the escaped character without the backslash.
      output += escape;
      index += 2;
      continue;
    }
    output += char;
    index += 1;
  }

  return output
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Splits an event line into exactly `count` fields, keeping commas inside the final field. */
function splitEventFields(value: string, count: number): string[] {
  const fields: string[] = [];
  let rest = value;
  for (let index = 0; index < count - 1; index += 1) {
    const comma = rest.indexOf(',');
    if (comma < 0) return [];
    fields.push(rest.slice(0, comma));
    rest = rest.slice(comma + 1);
  }
  fields.push(rest);
  return fields;
}

/**
 * Parses the `[Events]` section of an ASS/SSA document.
 * `[Script Info]`, `[V4 Styles]` and `[V4+ Styles]` are accepted and ignored; only dialogue
 * events matter for SRT.
 */
export function parseAss(assContent: string): SubtitleCue[] {
  const content = assContent.replace(/^\uFEFF/, '');
  const lines = content.split(/\r?\n/);
  let inEvents = false;
  let format: string[] = DEFAULT_EVENT_FORMAT.slice();
  const cues: SubtitleCue[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('[') && line.endsWith(']')) {
      inEvents = line.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents) continue;

    const lower = line.toLowerCase();
    if (lower.startsWith('format:')) {
      const declared = line
        .slice(line.indexOf(':') + 1)
        .split(',')
        .map((field) => field.trim().toLowerCase())
        .filter(Boolean);
      if (declared.length) {
        format = declared;
        // The text column must be identifiable; otherwise fall back to the ASS default order.
        if (!format.includes('text') || !format.includes('start') || !format.includes('end')) {
          format = DEFAULT_EVENT_FORMAT.slice();
        }
      }
      continue;
    }
    if (!lower.startsWith('dialogue:')) continue;

    const body = line.slice(line.indexOf(':') + 1).trim();
    const textIndex = format.indexOf('text');
    const startIndex = format.indexOf('start');
    const endIndex = format.indexOf('end');
    const fields = splitEventFields(body, format.length);
    if (fields.length < format.length) continue;

    const start = parseAssTime(fields[startIndex]);
    const end = parseAssTime(fields[endIndex]);
    if (start === null || end === null) continue;
    if (start < 0) continue;
    const text = stripAssText(fields[textIndex]);
    if (!text) continue;

    cues.push({
      start,
      end: end > start ? end : start + 1000,
      text,
    });
  }

  // Preserve file order for equal start times (Array.prototype.sort is stable in ES2019).
  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  return cues;
}

/** Serialises cues as standard SRT: sequential index, `HH:MM:SS,mmm --> HH:MM:SS,mmm`, blank line. */
export function cuesToSrt(cues: SubtitleCue[]): string {
  const blocks: string[] = [];
  let index = 1;
  for (const cue of cues) {
    if (!cue.text.trim()) continue;
    blocks.push(
      `${index}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.text.trim()}`
    );
    index += 1;
  }
  return blocks.length ? `${blocks.join('\n\n')}\n` : '';
}

/** The public converter required by the ASS/SSA support task. */
export function convertAssToSrt(assContent: string): string {
  return cuesToSrt(parseAss(assContent));
}

/** Parses SRT back into cues so the player can render the generated text with its own overlay. */
export function parseSrt(srtContent: string): SubtitleCue[] {
  const content = srtContent.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues: SubtitleCue[] = [];
  const timePattern =
    /(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})/;

  for (const block of content.split(/\n{2,}/)) {
    const lines = block.split('\n');
    if (!lines.length) continue;
    let timeLine = 0;
    // The optional numeric counter is the first line; some files omit it.
    if (!timePattern.test(lines[0])) timeLine = 1;
    const match = timePattern.exec(lines[timeLine] || '');
    if (!match) continue;
    const start = toMillis(match[1], match[2], match[3], match[4]);
    const end = toMillis(match[5], match[6], match[7], match[8]);
    const text = lines
      .slice(timeLine + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\{[^}]*\}/g, '')
      .trim();
    if (!text || start === null || end === null) continue;
    cues.push({ start, end: end > start ? end : start + 1000, text });
  }

  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  return cues;
}

function toMillis(h: string, m: string, s: string, fraction: string): number | null {
  const hours = Number(h);
  const minutes = Number(m);
  const seconds = Number(s);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  const millis =
    fraction.length === 1
      ? Number(fraction) * 100
      : fraction.length === 2
        ? Number(fraction) * 10
        : Number(fraction);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
}

/** Returns the cue active at `positionMs`, merging overlapping cues with a newline. */
export function cueAt(cues: SubtitleCue[], positionMs: number): string {
  let text = '';
  for (const cue of cues) {
    if (cue.start > positionMs) break; // cues are sorted by start
    if (positionMs >= cue.start && positionMs < cue.end) {
      text = text ? `${text}\n${cue.text}` : cue.text;
    }
  }
  return text;
}
