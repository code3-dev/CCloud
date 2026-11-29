import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, redactUrl, userMessageFor } from '../src/data/api-client';
import { API_KEY } from '../src/data/models';

test('redactUrl hides the API key from log output', () => {
  const url = `https://server-hi-speed-iran.info/api/movie/by/filtres/0/created/0/${API_KEY}`;
  const redacted = redactUrl(url);
  assert.equal(redacted.includes(API_KEY), false);
  assert.equal(redacted.includes('***'), true);
  assert.equal(redacted.startsWith('https://server-hi-speed-iran.info/api/'), true);
});

test('redactUrl never throws on malformed input', () => {
  assert.equal(redactUrl('not a url'), '(invalid url)');
});

test('userMessageFor maps every transport error to actionable text', () => {
  assert.match(userMessageFor(new ApiError('timeout', 'x')), /too long/i);
  assert.match(userMessageFor(new ApiError('network', 'x')), /network connection/i);
  assert.match(userMessageFor(new ApiError('http', 'x', 503)), /503/);
  assert.match(userMessageFor(new ApiError('parse', 'x')), /could not read/i);
  assert.match(userMessageFor(new Error('boom')), /went wrong/i);
});
