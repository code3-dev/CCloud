/**
 * Live integration check against the public CCloud API.
 *
 * Run with: npm run test:integration
 *
 * This is intentionally not part of `npm test`: it needs internet access and the live service
 * can rate-limit or be down. It verifies the exact endpoints, payload shapes and media headers
 * the TV app depends on, using the same parser and URL builder as production code.
 */
import assert from 'node:assert/strict';

// HttpClient and probeStream use window.setTimeout; Node exposes the same timer functions.
(globalThis as unknown as { window: typeof globalThis }).window = globalThis;

const { CCloudApi } = await import('../src/data/ccloud-api');
const { sortSources, isTrailerSource } = await import('../src/data/models');

const api = new CCloudApi();
const summary: string[] = [];

function log(line: string): void {
  summary.push(line);
  console.log(line);
}

async function main(): Promise<void> {
  log('CCloud live API check');

  const movies = await api.movies(0);
  assert.ok(movies.length > 0, 'movies page 0 must not be empty');
  assert.equal(movies.length <= 30, true);
  for (const movie of movies) {
    assert.equal(movie.kind, 'movie');
    assert.ok(movie.id > 0);
    assert.ok(movie.title.length > 0);
  }
  log(`movies: ${movies.length} items on page 0`);

  const series = await api.series(0);
  assert.ok(series.length > 0, 'series page 0 must not be empty');
  assert.equal(series.some((item) => item.kind === 'series'), true);
  log(`series: ${series.length} items on page 0`);

  const genres = await api.genres();
  const countries = await api.countries();
  assert.ok(genres.length > 0, 'genres must not be empty');
  assert.ok(countries.length > 0, 'countries must not be empty');
  log(`genres: ${genres.length}; countries: ${countries.length}`);

  const page2 = await api.movies(1);
  assert.ok(page2.length > 0, 'movies page 1 must not be empty');
  const overlap = new Set(movies.map((item) => item.id));
  assert.equal(page2.some((item) => overlap.has(item.id)), false, 'pages must not repeat ids');
  log(`pagination: page 1 returned ${page2.length} new items`);

  const query = movies[0].title.split(/\s+/)[0].slice(0, 8);
  const search = await api.search(query);
  assert.ok(Array.isArray(search.posters), 'search must return a posters array');
  log(`search(“${query}”): ${search.posters.length} results`);

  const seriesWithSeasons = series[0];
  const seasons = await api.seasons(seriesWithSeasons.id);
  assert.ok(Array.isArray(seasons), 'seasons must be an array');
  const episodes = seasons.reduce((total, season) => total + season.episodes.length, 0);
  log(`series ${seriesWithSeasons.id}: ${seasons.length} seasons, ${episodes} episodes`);
  if (seasons.length) {
    const withSources = seasons
      .flatMap((season) => season.episodes)
      .find((episode) => episode.sources.length > 0);
    assert.ok(withSources, 'at least one episode must expose sources');
    log(`episode ${withSources.id}: ${withSources.sources.length} sources`);
  }

  const playable = movies.find((movie) => movie.sources.some((source) => !isTrailerSource(source)));
  assert.ok(playable, 'at least one movie on page 0 must have a non-trailer source');
  const best = sortSources(playable.sources).find((source) => !isTrailerSource(source));
  assert.ok(best);
  const probe = await api.probeStream(best.url);
  assert.equal(probe.status >= 200 && probe.status < 400, true, `stream HEAD returned ${probe.status}`);
  log(`stream: ${probe.status} ${probe.contentType || '(no content-type)'} · ${best.quality}`);

  log('All live checks passed.');
}

main().catch((error) => {
  console.error('\nLive API check failed:');
  console.error(error instanceof Error ? error.stack || error.message : error);
  if (summary.length) console.error(`\nCompleted before failure:\n${summary.join('\n')}`);
  process.exitCode = 1;
});
