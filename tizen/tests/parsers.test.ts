import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCountries,
  parseGenres,
  parseMedia,
  parseMediaList,
  parseSeasons,
  parseSearchResult,
  parseSource,
  safeHttpUrl,
} from '../src/data/parsers';

const MOVIE = {
  id: 42,
  title: 'Sample Movie',
  description: 'A description',
  year: '2021',
  imdb: '7.4',
  rating: 8,
  duration: '1h 52m',
  classification: 'PG-13',
  image: 'posters/sample.jpg',
  cover: '/covers/sample.jpg',
  genres: [{ id: 3, title: 'Action' }],
  country: [{ id: 9, title: 'Iran', image: 'flags/ir.png' }],
  sources: [
    { id: 1, quality: '1080', type: 'mkv', url: 'https://cdn.example.com/a.mkv' },
    { id: 2, quality: 'تیزر', type: 'mp4', url: 'javascript:alert(1)' },
  ],
};

test('parseMedia normalises fields and filters unsafe sources', () => {
  const media = parseMedia(MOVIE);
  assert.ok(media);
  assert.equal(media.id, 42);
  assert.equal(media.kind, 'movie');
  assert.equal(media.title, 'Sample Movie');
  assert.equal(media.year, 2021);
  assert.equal(media.imdb, 7.4);
  assert.equal(media.image, 'https://server-hi-speed-iran.info/posters/sample.jpg');
  assert.equal(media.cover, 'https://server-hi-speed-iran.info/covers/sample.jpg');
  assert.equal(media.genres[0].title, 'Action');
  assert.equal(media.countries[0].title, 'Iran');
  assert.equal(media.sources.length, 1, 'javascript: sources are dropped');
  assert.equal(media.sources[0].type, 'mkv');
});

test('parseMedia accepts series kind hints and rejects missing ids', () => {
  const series = parseMedia({ id: 7, title: 'Show', sources: [] }, 'series');
  assert.ok(series);
  assert.equal(series.kind, 'series');
  assert.equal(parseMedia({ title: 'No id' }), null);
  assert.equal(parseMedia(null), null);
  assert.equal(parseMedia({ id: 0, title: 'Zero' }), null);
});

test('parseMedia supports country and countries arrays', () => {
  const a = parseMedia({ id: 1, title: 'A', country: [{ id: 1, title: 'IR' }] });
  const b = parseMedia({ id: 2, title: 'B', countries: [{ id: 2, title: 'TR' }] });
  assert.equal(a?.countries[0].title, 'IR');
  assert.equal(b?.countries[0].title, 'TR');
});

test('parseSource rejects non-http protocols and blank urls', () => {
  assert.equal(parseSource({ id: 1, url: 'javascript:void(0)' }), null);
  assert.equal(parseSource({ id: 1, url: '' }), null);
  assert.equal(parseSource({ id: 1, url: 'https://cdn/a.mp4' })?.id, 1);
});

test('safeHttpUrl resolves relative paths against the API origin', () => {
  assert.equal(safeHttpUrl('/x.png'), 'https://server-hi-speed-iran.info/x.png');
  assert.equal(safeHttpUrl('data:image/png;base64,AAAA'), '');
  assert.equal(safeHttpUrl(null), '');
});

test('parseSeasons keeps seasons and episodes', () => {
  const seasons = parseSeasons([
    {
      id: 3,
      title: 'Season 1',
      episodes: [
        { id: 10, title: 'Pilot', duration: '42m', sources: [{ id: 1, quality: '480', url: 'http://cdn/e1.mp4' }] },
        { id: 0, title: 'Invalid' },
      ],
    },
  ]);
  assert.equal(seasons.length, 1);
  assert.equal(seasons[0].episodes.length, 1);
  assert.equal(seasons[0].episodes[0].title, 'Pilot');
});

test('parseSearchResult accepts object and bare-array responses', () => {
  const fromObject = parseSearchResult({ posters: [MOVIE], channels: [1, 2] });
  assert.equal(fromObject.posters.length, 1);
  assert.equal(fromObject.channelCount, 2);
  const fromArray = parseSearchResult([MOVIE]);
  assert.equal(fromArray.posters.length, 1);
  assert.equal(parseSearchResult({}).posters.length, 0);
});

test('parseMediaList ignores malformed entries', () => {
  const items = parseMediaList([MOVIE, null, { id: -1 }, { id: 2, title: 'Two' }], 'movie');
  assert.equal(items.length, 2);
});

test('parseGenres sorts by title and parseCountries keeps imagery', () => {
  const genres = parseGenres([{ id: 2, title: 'Drama' }, { id: 1, title: 'Action' }]);
  assert.deepEqual(genres.map((genre) => genre.title), ['Action', 'Drama']);
  const countries = parseCountries([{ id: 1, title: 'Iran', image: 'i.png' }]);
  assert.equal(countries[0].image, 'https://server-hi-speed-iran.info/i.png');
});
