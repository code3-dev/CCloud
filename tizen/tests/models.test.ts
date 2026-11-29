import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDubbedSource,
  isTrailerSource,
  mentionsSubtitles,
  pickBestSource,
  sortSources,
  sourceLabel,
} from '../src/data/models';
import type { Source } from '../src/data/models';

function source(id: number, quality: string, url = `https://cdn/${id}.mp4`): Source {
  return { id, quality, type: 'mp4', url };
}

test('sortSources puts real qualities first and trailers last', () => {
  const sources = [
    source(1, 'تیزر'),
    source(2, '480 زیرنویس'),
    source(3, '1080 دوبله فارسی'),
    source(4, '720'),
  ];
  assert.deepEqual(
    sortSources(sources).map((item) => item.id),
    [3, 4, 2, 1]
  );
});

test('pickBestSource prefers the highest non-trailer quality', () => {
  assert.equal(pickBestSource([source(1, 'تیزر'), source(2, '480')])?.id, 2);
  assert.equal(pickBestSource([source(1, 'تیزر')])?.id, 1);
  assert.equal(pickBestSource([]), null);
});

test('source classification understands Persian quality labels', () => {
  assert.equal(isTrailerSource(source(1, 'تیزر')), true);
  assert.equal(isTrailerSource(source(1, 'Trailer 1080')), true);
  assert.equal(isDubbedSource(source(1, '1080 دوبله پارسی')), true);
  assert.equal(mentionsSubtitles(source(1, '480 زیرنویس')), true);
  assert.equal(mentionsSubtitles(source(1, '1080')), false);
});

test('sourceLabel uses the quality and falls back safely', () => {
  assert.equal(sourceLabel(source(1, ' 1080 ')), '1080');
  assert.equal(sourceLabel(source(2, '', 'https://x/y.mp4')), 'MP4');
});
