import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  convertAssToSrt,
  cueAt,
  formatSrtTime,
  parseAss,
  parseSrt,
  stripAssText,
} from '../src/player/ass-to-srt';

const HEADER = [
  '[Script Info]',
  'ScriptType: v4.00+',
  'Title: Test',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour',
  'Style: Default,Arial,48,&H00FFFFFF',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
].join('\n');

function ass(...events: string[]): string {
  return `${HEADER}\n${events.join('\n')}\n`;
}

describe('ASS timestamp conversion', () => {
  it('formats SRT times with milliseconds and unbounded hours', () => {
    assert.equal(formatSrtTime(0), '00:00:00,000');
    assert.equal(formatSrtTime(1_200), '00:00:01,200');
    assert.equal(formatSrtTime(3_600_000 * 100 + 61_000), '100:01:01,000');
  });

  it('converts centiseconds, milliseconds and tenths', () => {
    assert.equal(
      convertAssToSrt(ass('Dialogue: 0,0:00:01.20,0:00:03.50,Default,,0,0,0,,Hello')),
      '1\n00:00:01,200 --> 00:00:03,500\nHello\n'
    );
    assert.equal(
      convertAssToSrt(ass('Dialogue: 0,0:00:01.200,0:00:03.500,Default,,0,0,0,,Hello')),
      '1\n00:00:01,200 --> 00:00:03,500\nHello\n'
    );
    assert.equal(
      convertAssToSrt(ass('Dialogue: 0,0:00:01.2,0:00:03.5,Default,,0,0,0,,Hello')),
      '1\n00:00:01,200 --> 00:00:03,500\nHello\n'
    );
  });

  it('supports different hour digit lengths', () => {
    const srt = convertAssToSrt(ass('Dialogue: 0,1:02:03.45,10:02:03.45,Default,,0,0,0,,Long'));
    assert.match(srt, /01:02:03,450 --> 10:02:03,450/);
  });
});

describe('ASS parsing', () => {
  it('converts a basic dialogue event', () => {
    const cues = parseAss(ass('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Basic line'));
    assert.deepEqual(cues, [{ start: 1000, end: 2000, text: 'Basic line' }]);
  });

  it('converts SSA (V4 Styles) with the legacy Marked field', () => {
    const document = [
      '[Script Info]',
      'ScriptType: v4.00',
      '',
      '[V4 Styles]',
      'Format: Name, Fontname, Fontsize',
      'Style: Default,Arial,20',
      '',
      '[Events]',
      'Format: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: Marked=0,0:00:05.00,0:00:06.00,Default,,0,0,0,,SSA line',
    ].join('\n');
    assert.deepEqual(parseAss(document), [{ start: 5000, end: 6000, text: 'SSA line' }]);
  });

  it('preserves Persian and English UTF-8 text', () => {
    const srt = convertAssToSrt(
      ass(
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,سلام دنیا',
        'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Hello world'
      )
    );
    assert.match(srt, /سلام دنیا/);
    assert.match(srt, /Hello world/);
  });

  it('keeps commas inside the text field', () => {
    const cues = parseAss(
      ass('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Well, hello, there, friend')
    );
    assert.equal(cues[0].text, 'Well, hello, there, friend');
  });

  it('turns \\N and \\n into line breaks and \\h into a space', () => {
    assert.equal(stripAssText('One\\NTwo\\nThree\\hFour'), 'One\nTwo\nThree Four');
  });

  it('removes bold, italic, underline, colour, size and movement tags', () => {
    const text = stripAssText(
      '{\\b1}Bold{\\b0} {\\i1}italic{\\i0} {\\u1}under{\\u0} {\\c&H00FF00&}green{\\c} {\\fs60}big{\\fs} {\\pos(10,20)}moved {\\fad(100,200)}fade'
    );
    assert.equal(text, 'Bold italic under green big moved fade');
  });

  it('removes karaoke and transform tags', () => {
    assert.equal(stripAssText('{\\k20}Ka{\\k30}ra{\\k40}oke'), 'Karaoke');
    assert.equal(stripAssText('{\\t(0,500,\\frz90)}Spin'), 'Spin');
  });

  it('drops vector drawing commands but keeps the dialogue', () => {
    const text = stripAssText('{\\p1}m 0 0 l 100 0 100 100{\\p0}Sign text');
    assert.equal(text, 'Sign text');
  });

  it('honours a non-default Format column order', () => {
    const document = [
      '[Events]',
      'Format: Start, End, Text, Style, Layer, Name, MarginL, MarginR, MarginV, Effect',
      'Dialogue: 0:00:02.00,0:00:04.00,Text,Default,0,,0,0,0,',
    ].join('\n');
    assert.deepEqual(parseAss(document), [{ start: 2000, end: 4000, text: 'Text' }]);
  });

  it('skips malformed and missing timestamps without breaking valid events', () => {
    const cues = parseAss(
      ass(
        'Dialogue: 0,0:00:01.00,not-a-time,Default,,0,0,0,,Broken',
        'Dialogue: 0,0:99:01.00,0:99:02.00,Default,,0,0,0,,Out of range',
        'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Valid'
      )
    );
    assert.deepEqual(cues, [{ start: 3000, end: 4000, text: 'Valid' }]);
  });

  it('skips empty dialogue entries', () => {
    const cues = parseAss(
      ass(
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,',
        'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\b1}{\\b0}'
      )
    );
    assert.equal(cues.length, 0);
  });

  it('keeps overlapping cues at their original timing', () => {
    const document = ass(
      'Dialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,First',
      'Dialogue: 0,0:00:02.00,0:00:06.00,Default,,0,0,0,,Second'
    );
    const cues = parseAss(document);
    assert.deepEqual(
      cues.map((cue) => [cue.start, cue.end, cue.text]),
      [
        [1000, 5000, 'First'],
        [2000, 6000, 'Second'],
      ]
    );
    assert.equal(cueAt(cues, 3000), 'First\nSecond');
  });

  it('gives zero-length dialogue a visible duration', () => {
    const cues = parseAss(ass('Dialogue: 0,0:00:01.00,0:00:01.00,Default,,0,0,0,,Ping'));
    assert.deepEqual(cues, [{ start: 1000, end: 2000, text: 'Ping' }]);
  });

  it('handles a UTF-8 BOM and CRLF line endings', () => {
    const document = `\uFEFF${ass('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,BOM')}`.replace(
      /\n/g,
      '\r\n'
    );
    assert.deepEqual(parseAss(document), [{ start: 1000, end: 2000, text: 'BOM' }]);
  });

  it('converts a large file and keeps chronological order', () => {
    const events: string[] = [];
    for (let index = 0; index < 5000; index += 1) {
      const start = 5_000_000 - index * 1000; // deliberately descending
      const stamp = (ms: number): string => {
        const hours = Math.floor(ms / 3_600_000);
        const minutes = Math.floor((ms % 3_600_000) / 60_000);
        const seconds = Math.floor((ms % 60_000) / 1000);
        const centis = Math.floor((ms % 1000) / 10);
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
      };
      events.push(
        `Dialogue: 0,${stamp(start)},${stamp(start + 500)},Default,,0,0,0,,Line ${index}, with comma`
      );
    }
    const cues = parseAss(ass(...events));
    assert.equal(cues.length, 5000);
    assert.ok(cues[0].start <= cues[cues.length - 1].start);
    assert.equal(cues[0].text, 'Line 4999, with comma');
  });
});

describe('SRT round trip', () => {
  it('parses generated SRT back into cues', () => {
    const srt = convertAssToSrt(
      ass('Dialogue: 0,0:00:01.20,0:00:03.50,Default,,0,0,0,,Hello\\NWorld')
    );
    assert.deepEqual(parseSrt(srt), [{ start: 1200, end: 3500, text: 'Hello\nWorld' }]);
  });

  it('accepts SRT without an index line and strips simple HTML tags', () => {
    const cues = parseSrt('00:00:01,000 --> 00:00:02,000\n<i>Italic</i>');
    assert.deepEqual(cues, [{ start: 1000, end: 2000, text: 'Italic' }]);
  });

  it('returns an empty document when there are no valid events', () => {
    assert.equal(convertAssToSrt('[Events]\nFormat: Layer, Start, End, Text'), '');
  });
});
