import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCueText, extractCueText } from '../src/player/subtitle-text';

// Payloads captured from the TV's `onsubtitlechange` callback (Samsung UE50AU8000, Tizen 6.0).
const disclaimer = ' متن نمونه‌ی زیرنویس\r\u0000';
const titleCard = 'نسخه‌ی نمایشی ...\r<br>فارسی (THE MELTDOWN)\r\u0000';

test('extractCueText reads the cue from argument 2, not the numeric track type', () => {
  const args = ['2000', disclaimer, '0', {}];
  assert.equal(extractCueText(args), disclaimer);
  assert.notEqual(extractCueText(args), '0');
});

test('extractCueText survives a reordered argument list', () => {
  assert.equal(extractCueText(['0', '2', titleCard, {}]), titleCard);
});

test('extractCueText ignores numeric metadata and empty calls', () => {
  assert.equal(extractCueText(['5000', '', '0']), '');
  assert.equal(extractCueText([]), '');
  assert.equal(extractCueText([2000, null, undefined]), '');
});

test('cleanCueText strips NUL terminators and markup', () => {
  assert.equal(cleanCueText(disclaimer), 'متن نمونه‌ی زیرنویس');
  assert.equal(cleanCueText(titleCard), 'نسخه‌ی نمایشی ...\nفارسی (THE MELTDOWN)');
});

test('cleanCueText converts line breaks and inline styling tags', () => {
  assert.equal(cleanCueText('line one<br>line two'), 'line one\nline two');
  assert.equal(cleanCueText('line one<br />line two'), 'line one\nline two');
  assert.equal(cleanCueText('<i>italic</i>\r\ndruhé'), 'italic\ndruhé');
  assert.equal(cleanCueText('{\\an8}top position'), 'top position');
});

test('cleanCueText decodes the entities SRT writers emit', () => {
  assert.equal(cleanCueText('Tom &amp; Jerry &lt;3'), 'Tom & Jerry <3');
  assert.equal(cleanCueText('a&nbsp;b'), 'a b');
});

test('cleanCueText collapses blank runs and trims edges', () => {
  assert.equal(cleanCueText('\r\n  hello  \r\n\r\n\r\nworld\r\n'), 'hello\n\nworld');
});
