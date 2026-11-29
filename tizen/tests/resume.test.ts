import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStorage } from './helpers';

installBrowserStorage();

const { ResumeService, resumeKey } = await import('../src/data/resume');

test('resumeKey is stable and changes with the source', () => {
  const a = resumeKey('movie', 5, 10, 'https://cdn/a.mkv');
  const b = resumeKey('movie', 5, 10, 'https://cdn/a.mkv');
  const c = resumeKey('movie', 5, 11, 'https://cdn/a.mkv');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^movie:5:10$/);
  assert.notEqual(
    resumeKey('movie', 5, 0, 'https://cdn/a.mkv'),
    resumeKey('movie', 5, 0, 'https://cdn/b.mkv')
  );
});

test('positions under fifteen seconds are not stored', () => {
  const resume = new ResumeService();
  const key = resumeKey('movie', 1, 1, 'https://cdn/a.mkv');
  resume.clear(key);
  resume.set(key, 9_000, 600_000);
  assert.equal(resume.get(key), null);
  resume.set(key, 30_000, 600_000);
  assert.equal(resume.get(key)?.position, 30_000);
});

test('positions near the end clear the resume point', () => {
  const resume = new ResumeService();
  const key = resumeKey('movie', 2, 2, 'https://cdn/a.mkv');
  resume.set(key, 100_000, 110_000);
  assert.equal(resume.get(key)?.position, 100_000);
  resume.set(key, 105_000, 110_000);
  assert.equal(resume.get(key), null);
});

test('resume points persist across instances', () => {
  const key = resumeKey('movie', 3, 3, 'https://cdn/a.mkv');
  const first = new ResumeService();
  first.set(key, 42_000, 600_000);
  const second = new ResumeService();
  assert.equal(second.get(key)?.position, 42_000);
  second.clear(key);
});
