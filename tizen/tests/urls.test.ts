import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countriesUrl,
  countryPostersUrl,
  genresUrl,
  moviesUrl,
  searchUrl,
  seasonsUrl,
  seriesUrl,
} from '../src/data/ccloud-api';
import { API_BASE, API_KEY } from '../src/data/models';

test('movie and series urls match the verified API contract', () => {
  assert.equal(
    moviesUrl(0),
    `${API_BASE}/movie/by/filtres/0/created/0/${API_KEY}`
  );
  assert.equal(
    seriesUrl(2, 5, 'imdb'),
    `${API_BASE}/serie/by/filtres/5/imdb/2/${API_KEY}`
  );
});

test('season, search and catalogue urls use the exact paths', () => {
  assert.equal(seasonsUrl(88), `${API_BASE}/season/by/serie/88/${API_KEY}/`);
  assert.equal(genresUrl(), `${API_BASE}/genre/all/${API_KEY}`);
  assert.equal(countriesUrl(), `${API_BASE}/country/all/${API_KEY}/`);
  assert.equal(
    countryPostersUrl(12, 1, 'year'),
    `${API_BASE}/poster/by/filtres/0/12/year/1/${API_KEY}`
  );
});

test('search encodes spaces and non-ASCII queries', () => {
  assert.equal(searchUrl('hello world'), `${API_BASE}/search/hello%20world/${API_KEY}/`);
  assert.equal(searchUrl('  avatar  '), `${API_BASE}/search/avatar/${API_KEY}/`);
  assert.equal(searchUrl('فیلم'), `${API_BASE}/search/${encodeURIComponent('فیلم')}/${API_KEY}/`);
});
