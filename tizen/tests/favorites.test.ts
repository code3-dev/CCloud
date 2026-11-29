import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStorage } from './helpers';

installBrowserStorage();

const { FavoritesService } = await import('../src/data/favorites');
const { parseMedia } = await import('../src/data/parsers');

const movie = parseMedia({
  id: 11,
  title: 'Favourite Movie',
  year: 2022,
  imdb: 8.1,
  genres: [{ id: 1, title: 'Drama' }],
  sources: [{ id: 5, quality: '1080', type: 'mkv', url: 'https://cdn.example.com/movie.mkv' }],
})!;

test('toggle adds and removes a title', () => {
  const favorites = new FavoritesService();
  favorites.clear();
  assert.equal(favorites.has('movie', 11), false);

  assert.equal(favorites.toggle(movie), true);
  assert.equal(favorites.has('movie', 11), true);
  assert.equal(favorites.list().length, 1);
  assert.equal(favorites.list()[0].title, 'Favourite Movie');

  assert.equal(favorites.toggle(movie), false);
  assert.equal(favorites.has('movie', 11), false);
  assert.equal(favorites.list().length, 0);
});

test('favourites persist across service instances', () => {
  const first = new FavoritesService();
  first.clear();
  first.toggle(movie);

  const second = new FavoritesService();
  assert.equal(second.has('movie', 11), true);
  second.remove('movie', 11);
  assert.equal(second.list().length, 0);
});

test('remove and clear emit change events', () => {
  const favorites = new FavoritesService();
  favorites.clear();
  let changes = 0;
  const off = favorites.onChange.on(() => {
    changes += 1;
  });
  favorites.toggle(movie);
  favorites.remove('movie', 11);
  off();
  favorites.toggle(movie);
  assert.equal(changes, 2);
});

test('no more than 200 titles are retained', () => {
  const favorites = new FavoritesService();
  favorites.clear();
  for (let id = 1; id <= 205; id += 1) {
    const item = parseMedia({ id, title: `Title ${id}` })!;
    favorites.toggle(item);
  }
  assert.equal(favorites.list().length, 200);
  assert.equal(favorites.has('movie', 1), false, 'oldest entries are evicted');
  assert.equal(favorites.has('movie', 205), true);
});
