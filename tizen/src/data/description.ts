/**
 * The live API has no separate synopsis field. `description` is a Persian metadata sheet:
 *
 *   نام اصلی:     The Hotline
 *   امتیاز فیلم:  6.8/ 10
 *   نام پارسی:    خط ویژه
 *   ژانر : مستند , کوتاه
 *   ...
 *   خلاصه داستان :
 *   داستان یک خط تماس اورژانسی ...
 *   زیرنویس چسبیده پارسی
 *
 * Pasting that sheet into the Synopsis card buried the actual story under duplicate metadata.
 * This module splits the sheet into fields so the top of the detail page can show the story and
 * the remaining fields can join the Details card.
 */

export interface ParsedDescription {
  /** The plot paragraph (خلاصه داستان / خلاصه سریال), notes stripped. */
  synopsis: string;
  /** Value of نام اصلی / نام اصلی سریال. */
  originalTitle: string;
  /** Value of نام پارسی / نام پارسی سریال. */
  persianTitle: string;
  /** Value of نام فیلم. In older sheets this can be either the original or the Persian title. */
  filmName: string;
  director: string;
  cast: string;
  language: string;
  /** سال تولید / سال انتشار / تاریخ انتشار, verbatim. */
  releaseDate: string;
  network: string;
  status: string;
  episodeCount: string;
  ageRating: string;
  /** True when at least one metadata label was recognised. */
  structured: boolean;
}

const LABELS = [
  'نام اصلی سریال',
  'نام پارسی سریال',
  'خلاصه سریال',
  'امتیاز سریال',
  'تعداد قسمت ها',
  'وضعیت سریال',
  'وضعیت مینی سریال',
  'پخش از شبکه',
  'شبکه پخش',
  'نام اصلی',
  'نام پارسی',
  'نام فیلم',
  'خلاصه داستان',
  'امتیاز فیلم',
  'سایر عناوین',
  'محصول کشور',
  'سال تولید',
  'سال انتشار',
  'تاریخ انتشار',
  'کارگردان',
  'ستارگان',
  'بازیگران',
  'رده سنی',
  'محصول',
  'فرمت',
  'کیفیت',
  'حجم',
  'ژانر',
  'زبان',
  'زیرنویس',
].sort((a, b) => b.length - a.length);

interface Block {
  key: string;
  lines: string[];
}

/** A label line starts with a known label followed by a colon or whitespace. */
function splitLabel(line: string): { key: string; rest: string } | null {
  for (const key of LABELS) {
    if (!line.startsWith(key)) continue;
    const tail = line.slice(key.length);
    if (tail && !/^[\s:：]/.test(tail)) continue;
    return { key, rest: tail.replace(/^[\s:：]+/, '').trim() };
  }
  return null;
}

const TRAILING_NOTE = /^(زیرنویس|دوبله|کیفیت|حجم|فرمت|برای تماشای)\b/;

function storyText(lines: string[]): string {
  const kept: string[] = [];
  for (const line of lines) {
    const text = line.trim();
    if (!text) continue;
    if (TRAILING_NOTE.test(text)) continue;
    kept.push(text);
  }
  return kept.join(' ');
}

function tidy(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function unique(values: string[]): string[] {
  return values.filter((value, index) => value && values.indexOf(value) === index);
}

export function parseDescription(raw: string): ParsedDescription {
  const blocks: Block[] = [];
  let current: Block | null = null;

  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');
  for (const source of lines) {
    const line = source.trim();
    if (!line) continue;
    const label = splitLabel(line);
    if (label) {
      current = { key: label.key, lines: label.rest ? [label.rest] : [] };
      blocks.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      current = { key: '', lines: [line] };
      blocks.push(current);
    }
  }

  /**
   * First block for any of the aliases. `skipRepeated` matters for کیفیت/حجم: a size list can
   * contain its own "کیفیت 480 (250 مگابایت)" lines which must not replace the real quality row.
   */
  const pick = (keys: string[]): string => {
    for (const key of keys) {
      const block = blocks.find((entry) => entry.key === key);
      if (!block) continue;
      const value = tidy(block.lines.join(' '));
      if (value) return value;
    }
    return '';
  };

  const storyBlock =
    blocks.find((entry) => entry.key === 'خلاصه داستان') ||
    blocks.find((entry) => entry.key === 'خلاصه سریال') ||
    null;

  const synopsis = storyBlock ? storyText(storyBlock.lines) : '';
  const structured = blocks.some((entry) => entry.key !== '');

  return {
    synopsis,
    originalTitle: pick(['نام اصلی سریال', 'نام اصلی']),
    persianTitle: pick(['نام پارسی سریال', 'نام پارسی']),
    filmName: pick(['نام فیلم']),
    director: pick(['کارگردان']),
    cast: pick(['ستارگان', 'بازیگران']),
    language: pick(['زبان']),
    releaseDate: pick(['سال تولید', 'سال انتشار', 'تاریخ انتشار']),
    network: pick(['پخش از شبکه', 'شبکه پخش']),
    status: pick(['وضعیت سریال', 'وضعیت مینی سریال']),
    episodeCount: pick(['تعداد قسمت ها']),
    ageRating: pick(['رده سنی']),
    structured,
  };
}

/**
 * Text for the Synopsis card. Falls back to the whole description for sheets with no story
 * label (a few catalogue entries are announcements rather than films).
 */
export function synopsisFor(description: string): string {
  const parsed = parseDescription(description);
  if (parsed.synopsis) return parsed.synopsis;
  return tidy(String(description || ''));
}

/** Persian title for the Details card, tolerating older sheets that only carry نام فیلم. */
export function persianTitleFor(parsed: ParsedDescription, mediaTitle: string): string {
  if (parsed.persianTitle) return parsed.persianTitle;
  if (parsed.filmName && parsed.filmName !== mediaTitle) return parsed.filmName;
  return '';
}

/** Original title when the sheet names one that differs from the catalogue title. */
export function originalTitleFor(parsed: ParsedDescription, mediaTitle: string): string {
  if (parsed.originalTitle && parsed.originalTitle !== mediaTitle) return parsed.originalTitle;
  return '';
}

/** Release year/date when the catalogue's own year is missing or only partially filled. */
export function releaseDateFor(parsed: ParsedDescription, year: number): string {
  if (!parsed.releaseDate) return '';
  if (!year) return parsed.releaseDate;
  return parsed.releaseDate.indexOf(String(year)) >= 0 ? '' : parsed.releaseDate;
}

/** Cast/series metadata that should appear in the Details card. */
export function castList(parsed: ParsedDescription): string {
  return unique(
    parsed.cast
      .split(/[,،]/)
      .map((value) => tidy(value))
      .filter(Boolean)
  ).join('، ');
}
