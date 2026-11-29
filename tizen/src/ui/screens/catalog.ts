import { Screen, ScreenContext } from '../../core/context';
import { h, icon } from '../../core/dom';
import { ApiError, userMessageFor } from '../../data/api-client';
import {
  Country,
  Genre,
  Media,
  MediaKind,
  SortMode,
  Source,
  isTrailerSource,
  pickBestSource,
  sortSources,
} from '../../data/models';
import { observeImages } from '../../data/images';
import type { PlaybackRequest } from '../../player/types';
import {
  button,
  chip,
  chipRail,
  hero,
  iconButton,
  posterCard,
  renderInto,
  skeletonGrid,
  statePanel,
  typeLabel,
} from '../components';

interface CatalogCacheEntry {
  items: Media[];
  page: number;
  hasMore: boolean;
}

const CACHE = new Map<string, CatalogCacheEntry>();
const CACHE_LIMIT = 12;

const SORTS: Array<{ value: SortMode; label: string }> = [
  { value: 'created', label: 'Newest' },
  { value: 'year', label: 'Year' },
  { value: 'imdb', label: 'IMDb' },
];

export class CatalogScreen implements Screen {
  readonly el: HTMLElement;
  private readonly kind: MediaKind;
  private readonly section: string;
  private readonly screenHost: HTMLElement;
  private sort: SortMode = 'created';
  private genreId = 0;
  private countryId = 0;
  private countryTitle = '';
  private items: Media[] = [];
  private page = 0;
  private hasMore = true;
  private loading = false;
  private error: string | null = null;
  private controller: AbortController | null = null;
  private requestToken = 0;
  private destroyed = false;
  private renderedCount = 0;
  private firstChip: HTMLElement | null = null;
  private grid: HTMLElement | null = null;
  private observer: IntersectionObserver | null = null;
  private unsubscribeFocus: (() => void) | null = null;
  private genresLoaded = false;
  private countriesPromise: Promise<void> | null = null;
  private firstLoadDone = false;

  private readonly heroHost: HTMLElement;
  private readonly gridHost: HTMLElement;
  private readonly statusHost: HTMLElement;
  private readonly footer: HTMLElement;
  private readonly genreRailHost: HTMLElement;
  private readonly sortHost: HTMLElement;
  private readonly countryHost: HTMLElement;
  private readonly countLabel: HTMLElement;

  constructor(private readonly ctx: ScreenContext) {
    this.kind = ctx.params.kind === 'series' ? 'series' : 'movie';
    this.section =
      typeof ctx.params.__section === 'string' && ctx.params.__section
        ? ctx.params.__section
        : this.kind === 'series'
          ? 'series'
          : 'movies';
    this.screenHost = ctx.shellScreenHost;
    this.countryId = Number(ctx.params.countryId) || 0;
    this.countryTitle = typeof ctx.params.countryTitle === 'string' ? ctx.params.countryTitle : '';

    this.heroHost = h('div', { class: 'hero-host' });
    this.gridHost = h('div', { class: 'grid-host' });
    this.statusHost = h('div', { class: 'status-host' });
    this.footer = h('div', { class: 'catalog-footer', attrs: { 'aria-live': 'polite' } });
    this.genreRailHost = h('div', { class: 'genre-rail-host' });
    this.sortHost = h('div', { class: 'sort-host' });
    this.countryHost = h('div', { class: 'country-host' });
    this.countLabel = h('span', { class: 'catalog-count' });

    this.el = h('section', { class: 'screen catalog-screen' }, [
      this.buildHeader(),
      this.heroHost,
      h('div', { class: 'filter-panel' }, [
        h('div', { class: 'filter-row' }, [
          h('span', { class: 'filter-label', text: 'Sort' }),
          this.sortHost,
          h('span', { class: 'filter-divider' }),
          h('span', { class: 'filter-label', text: 'Country' }),
          this.countryHost,
          this.countLabel,
        ]),
        h('div', { class: 'filter-row filter-row-genres' }, [
          h('span', { class: 'filter-label', text: 'Genre' }),
          this.genreRailHost,
        ]),
      ]),
      this.statusHost,
      this.gridHost,
      this.footer,
    ]);

    this.syncChrome();
    this.restoreOrLoad();
    this.loadGenres();
    this.unsubscribeFocus = this.ctx.focus.onFocusChange.on((element) => {
      if (!this.el.contains(element)) return;
      const cards = this.grid ? Array.from(this.grid.querySelectorAll<HTMLElement>('[data-media-key]')) : [];
      const index = cards.indexOf(element);
      if (index >= 0 && index >= cards.length - 6 && this.hasMore && !this.loading) {
        this.loadPage(false);
      }
    });
  }

  initialFocus(): HTMLElement | null {
    const firstCard = this.grid ? this.grid.querySelector<HTMLElement>('[data-media-key]') : null;
    return firstCard || this.firstChip || this.el.querySelector<HTMLElement>('[data-focusable]');
  }

  onShow(): void {
    observeImages(this.el);
  }

  onBack(): boolean {
    return false;
  }

  onKey(event: KeyboardEvent): boolean {
    return false;
  }

  destroy(): void {
    this.destroyed = true;
    this.requestToken += 1;
    this.controller?.abort();
    this.observer?.disconnect();
    this.unsubscribeFocus?.();
  }

  private buildHeader(): HTMLElement {
    const isSeries = this.kind === 'series';
    const title = isSeries ? 'Series' : 'Movies';
    return h('header', { class: 'screen-head' }, [
      h('div', { class: 'screen-heading' }, [
        h('p', { class: 'eyebrow', text: isSeries ? 'Series library' : 'Movie library' }),
        h('h1', { class: 'screen-title', text: title }),
        h('p', {
          class: 'screen-subtitle',
          text: isSeries
            ? 'Browse seasons and episodes from the CCloud catalogue.'
            : 'Fresh releases, sorted the way the original app sorted them.',
        }),
      ]),
      h('div', { class: 'screen-actions' }, [
        button('Refresh', {
          variant: 'secondary',
          iconName: 'refresh',
          onSelect: () => this.refresh(),
        }),
      ]),
    ]);
  }

  private syncChrome(): void {
    // Sort chips
    renderInto(
      this.sortHost,
      SORTS.map((entry) =>
        chip(entry.label, {
          active: entry.value === this.sort,
          onSelect: () => {
            if (this.sort === entry.value) return;
            this.sort = entry.value;
            this.syncChrome();
            this.reload();
          },
          dataset: { sort: entry.value },
        })
      )
    );

    // Country chip
    const label = this.countryId ? this.countryTitle || `Country ${this.countryId}` : 'All countries';
    renderInto(this.countryHost, [
      chip(label, {
        active: Boolean(this.countryId),
        onSelect: () => this.openCountryPicker(),
      }),
      this.countryId
        ? iconButton('Clear country filter', 'close', () => {
            this.countryId = 0;
            this.countryTitle = '';
            this.syncChrome();
            this.reload();
          }, 'chip-clear')
        : null,
    ]);

    this.firstChip = this.sortHost.querySelector<HTMLElement>('[data-focusable]');
  }

  private renderGenreRail(): void {
    if (!this.genresLoaded) {
      renderInto(this.genreRailHost, [h('span', { class: 'muted', text: 'Loading genres…' })]);
      return;
    }
    const genres = this.genres;
    const nodes: HTMLElement[] = [
      chip('All genres', {
        active: this.genreId === 0,
        onSelect: () => {
          if (this.genreId === 0) return;
          this.genreId = 0;
          this.renderGenreRail();
          this.reload();
        },
      }),
    ];
    for (const genre of genres) {
      nodes.push(
        chip(genre.title, {
          active: this.genreId === genre.id,
          onSelect: () => {
            if (this.genreId === genre.id) return;
            this.genreId = genre.id;
            this.renderGenreRail();
            this.reload();
          },
          dataset: { genre: String(genre.id) },
        })
      );
    }
    renderInto(this.genreRailHost, [chipRail(nodes, 'genre-rail')]);
  }

  private genres: Genre[] = [];

  private loadGenres(): void {
    this.ctx.api
      .genres()
      .then((genres) => {
        if (this.destroyed) return;
        this.genres = genres;
        this.genresLoaded = true;
        this.renderGenreRail();
      })
      .catch((error) => {
        if (this.destroyed) return;
        this.genresLoaded = false;
        renderInto(this.genreRailHost, [
          h('span', { class: 'muted', text: 'Genres unavailable — sort still works.' }),
        ]);
        console.warn('[catalog] genres failed', error);
      });
  }

  private cacheKey(): string {
    return `${this.kind}:${this.sort}:${this.genreId}:${this.countryId}`;
  }

  private restoreOrLoad(): void {
    const cached = CACHE.get(this.cacheKey());
    if (cached) {
      this.items = cached.items.slice();
      this.page = cached.page;
      this.hasMore = cached.hasMore;
      this.renderAll(true);
      return;
    }
    this.loadPage(true);
  }

  private reload(): void {
    this.requestToken += 1;
    this.controller?.abort();
    this.items = [];
    this.page = 0;
    this.hasMore = true;
    this.error = null;
    this.renderedCount = 0;
    this.renderAll(true);
    this.loadPage(true);
  }

  private async loadPage(reset: boolean): Promise<void> {
    if (this.loading && !reset) return;
    if (!this.hasMore && !reset) return;
    if (reset) {
      this.requestToken += 1;
      this.controller?.abort();
    }
    const token = this.requestToken;
    const controller = new AbortController();
    this.controller = controller;
    this.loading = true;
    this.error = null;
    if (reset) {
      this.page = 0;
      this.items = [];
      this.renderedCount = 0;
    }
    this.renderAll(reset);

    try {
      const options = { signal: controller.signal };
      const pageItems = this.countryId
        ? await this.ctx.api.countryPosters(this.countryId, this.page, this.sort, options)
        : this.kind === 'series'
          ? await this.ctx.api.series(this.page, this.genreId, this.sort, options)
          : await this.ctx.api.movies(this.page, this.genreId, this.sort, options);
      if (this.destroyed || token !== this.requestToken) return;

      const seen = new Set(this.items.map((item) => `${item.kind}:${item.id}`));
      for (const item of pageItems) {
        const key = `${item.kind}:${item.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        this.items.push(item);
      }
      this.hasMore = pageItems.length >= 30;
      this.page += 1;
      this.loading = false;
      this.error = null;
      this.saveCache();
      this.renderAll(reset);
      this.afterFirstPage(reset);
    } catch (error) {
      if (this.destroyed || token !== this.requestToken) return;
      if (error instanceof ApiError && error.kind === 'aborted') return;
      this.loading = false;
      this.error = userMessageFor(error);
      this.renderAll(reset);
      console.warn('[catalog] load failed', error);
    }
  }

  private saveCache(): void {
    if (CACHE.size > CACHE_LIMIT) {
      const oldest = CACHE.keys().next().value;
      if (oldest !== undefined) CACHE.delete(oldest);
    }
    CACHE.set(this.cacheKey(), {
      items: this.items.slice(),
      page: this.page,
      hasMore: this.hasMore,
    });
  }

  private afterFirstPage(reset: boolean): void {
    if (!reset) return;
    if (!this.firstLoadDone) {
      this.firstLoadDone = true;
      const firstCard = this.grid?.querySelector<HTMLElement>('[data-media-key]');
      if (firstCard) this.ctx.focus.focus(firstCard);
    }
    // The observer sentinel becomes visible after render; this also fills short pages.
    window.setTimeout(() => this.maybeLoadMore(), 80);
  }

  private renderAll(reset: boolean): void {
    if (this.destroyed) return;
    this.renderHero();
    this.renderStatusAndGrid(reset);
    this.renderFooter();
    this.countLabel.textContent = this.items.length
      ? `${this.items.length} ${this.items.length === 1 ? 'title' : 'titles'}`
      : '';
    if (reset) this.attachObserver();
  }

  private renderHero(): void {
    if (!this.items.length) {
      if (this.heroHost.firstChild) this.heroHost.textContent = '';
      return;
    }
    const media = this.items[0];
    const key = `${media.kind}:${media.id}:${this.countryId}:${this.genreId}:${this.sort}`;
    if (this.heroHost.dataset.key === key) return;
    this.heroHost.dataset.key = key;
    const trailer = media.sources.find((source) => isTrailerSource(source));
    const node = hero(media, {
      primaryLabel: media.kind === 'series' ? 'View episodes' : 'Play now',
      onPrimary: () => {
        if (media.kind === 'series') this.openDetail(media);
        else {
          const source = pickBestSource(media.sources);
          if (source) this.openPlayer(media, source);
          else this.ctx.toast('No playable source is listed for this title.', 'error');
        }
      },
      onDetails: () => this.openDetail(media),
      onTrailer: trailer ? () => this.openPlayer(media, trailer) : undefined,
    });
    renderInto(this.heroHost, [node]);
  }

  private renderStatusAndGrid(reset: boolean): void {
    const initialLoading = this.loading && !this.items.length;
    const initialError = this.error && !this.items.length;

    if (initialError) {
      this.gridHost.textContent = '';
      this.grid = null;
      this.renderedCount = 0;
      renderInto(this.statusHost, [
        statePanel({
          iconName: 'info',
          tone: 'error',
          title: 'Could not load the catalogue',
          message: this.error || undefined,
          actionLabel: 'Retry',
          onAction: () => this.reload(),
        }),
      ]);
      return;
    }

    this.statusHost.textContent = '';

    if (initialLoading) {
      this.gridHost.textContent = '';
      const skeleton = skeletonGrid(12);
      this.gridHost.appendChild(skeleton);
      this.grid = null;
      this.renderedCount = 0;
      return;
    }

    if (!this.grid || reset) {
      this.gridHost.textContent = '';
      this.grid = h('div', { class: 'poster-grid' });
      this.gridHost.appendChild(this.grid);
      this.renderedCount = 0;
    }

    if (!this.items.length) {
      renderInto(this.gridHost, [
        statePanel({
          iconName: 'search',
          title: 'Nothing here yet',
          message: 'This filter returned no titles. Try another genre, country or sort order.',
          actionLabel: 'Clear filters',
          onAction: () => this.clearFilters(),
        }),
      ]);
      this.grid = null;
      return;
    }

    this.appendCards();
  }

  private appendCards(): void {
    if (!this.grid) return;
    const slice = this.items.slice(this.renderedCount);
    if (!slice.length) return;
    const fragment = document.createDocumentFragment();
    for (const media of slice) {
      fragment.appendChild(posterCard(media, (item) => this.openDetail(item)));
    }
    this.grid.appendChild(fragment);
    this.renderedCount = this.items.length;
    observeImages(this.grid);
  }

  private renderFooter(): void {
    const children: HTMLElement[] = [];
    if (this.loading && this.items.length) {
      children.push(h('span', { class: 'spinner small' }), h('span', { text: 'Loading more…' }));
    } else if (this.error && this.items.length) {
      children.push(h('span', { class: 'footer-error', text: this.error }));
      children.push(
        button('Retry', { variant: 'secondary', onSelect: () => this.loadPage(false) })
      );
    } else if (!this.hasMore && this.items.length) {
      children.push(h('span', { class: 'footer-end', text: 'End of catalogue' }));
    } else if (!this.loading && this.items.length) {
      children.push(h('span', { class: 'footer-end', text: 'Scroll for more' }));
    }
    renderInto(this.footer, children);
  }

  private attachObserver(): void {
    this.observer?.disconnect();
    if (typeof IntersectionObserver !== 'function') return;
    const sentinel = h('div', { class: 'scroll-sentinel', attrs: { 'aria-hidden': 'true' } });
    this.footer.appendChild(sentinel);
    this.observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) this.maybeLoadMore();
      },
      { root: null, rootMargin: '600px 0px' }
    );
    this.observer.observe(sentinel);
  }

  private maybeLoadMore(): void {
    if (this.destroyed || this.loading || !this.hasMore) return;
    if (this.items.length === 0) return;
    this.loadPage(false);
  }

  private clearFilters(): void {
    this.genreId = 0;
    this.countryId = 0;
    this.countryTitle = '';
    this.sort = 'created';
    this.syncChrome();
    this.renderGenreRail();
    this.reload();
  }

  private refresh(): void {
    CACHE.delete(this.cacheKey());
    this.reload();
    this.ctx.toast('Refreshing catalogue…', 'info', 1600);
    try {
      this.screenHost.scrollTo({ top: 0, behavior: 'auto' });
    } catch (error) {
      this.screenHost.scrollTop = 0;
    }
  }

  private openDetail(media: Media): void {
    this.ctx.router.push('detail', { media, __section: this.section });
  }

  private openPlayer(media: Media, source: Source): void {
    const request: PlaybackRequest = {
      media,
      source,
      sources: sortSources(media.sources),
      mode: 'movie',
      title: media.title,
      subtitle: media.year ? `${media.year} · ${typeLabel(media)}` : typeLabel(media),
    };
    this.ctx.router.push('player', { request, __section: this.section });
  }

  private openCountryPicker(): void {
    const handle = this.ctx.modal.open({
      title: 'Filter by country',
      subtitle: 'Catalogue from one production country',
      width: 'large',
      body: h('div', { class: 'country-modal-body' }, [h('div', { class: 'spinner-wrap' }, [
        h('span', { class: 'spinner' }),
        h('span', { class: 'spinner-label', text: 'Loading countries…' }),
      ])]),
      actions: [],
      dismissible: true,
    });
    this.loadCountries().then(
      (countries) => {
        if (!this.ctx.modal.isOpen()) return;
        const grid = h('div', { class: 'country-grid' });
        const all = h('button', {
          class: `country-option${this.countryId === 0 ? ' is-selected' : ''}`,
          text: 'All countries',
          attrs: { type: 'button' },
          focusable: true,
        });
        all.addEventListener('click', () => {
          this.ctx.modal.close();
          this.countryId = 0;
          this.countryTitle = '';
          this.syncChrome();
          this.reload();
        });
        grid.appendChild(all);
        for (const country of countries) {
          const option = h(
            'button',
            {
              class: `country-option${this.countryId === country.id ? ' is-selected' : ''}`,
              attrs: { type: 'button' },
              dataset: { countryId: String(country.id) },
              focusable: true,
            },
            [
              country.image ? h('img', { class: 'country-flag', attrs: { 'data-src': country.image, alt: '' } }) : null,
              h('span', { text: country.title }),
            ]
          );
          option.addEventListener('click', () => {
            this.ctx.modal.close();
            this.countryId = country.id;
            this.countryTitle = country.title;
            this.syncChrome();
            this.reload();
          });
          grid.appendChild(option);
        }
        const body = handle.panel.querySelector<HTMLElement>('.modal-body');
        if (!body) return;
        renderInto(body, [grid]);
        this.ctx.focus.focusFirst(handle.panel);
      },
      (error) => {
        if (!this.ctx.modal.isOpen()) return;
        const body = handle.panel.querySelector<HTMLElement>('.modal-body');
        if (!body) return;
        renderInto(body, [
          statePanel({
            iconName: 'info',
            tone: 'error',
            title: 'Countries unavailable',
            message: userMessageFor(error),
            actionLabel: 'Retry',
            onAction: () => {
              this.countriesPromise = null;
              this.ctx.modal.close();
              this.openCountryPicker();
            },
          }),
        ]);
        this.ctx.focus.focusFirst(handle.panel);
      }
    );
  }

  private async loadCountries(): Promise<Country[]> {
    if (!this.countriesPromise) {
      this.countriesPromise = this.ctx.api.countries().then(
        () => undefined,
        (error) => {
          this.countriesPromise = null;
          throw error;
        }
      );
    }
    await this.countriesPromise;
    return this.ctx.api.countries();
  }
}
