import { Screen, ScreenContext } from '../../core/context';
import { h, icon } from '../../core/dom';
import { ApiError, userMessageFor } from '../../data/api-client';
import {
  Episode,
  Media,
  Season,
  Source,
  isTrailerSource,
  pickBestSource,
  sortSources,
} from '../../data/models';
import { parseMedia } from '../../data/parsers';
import {
  castList,
  originalTitleFor,
  parseDescription,
  persianTitleFor,
  releaseDateFor,
  synopsisFor,
} from '../../data/description';
import { observeImages } from '../../data/images';
import { resumeKey } from '../../data/resume';
import { formatTime } from '../../player/format';
import type { PlaybackRequest } from '../../player/types';
import {
  button,
  chip,
  chipRail,
  countryList,
  formatScore,
  genreList,
  initials,
  renderInto,
  sourceQualityChip,
  statePanel,
  typeLabel,
} from '../components';

export class DetailScreen implements Screen {
  readonly el: HTMLElement;
  private readonly media: Media | null;
  private readonly section: string;
  private readonly infoHost: HTMLElement;
  private readonly actionHost: HTMLElement;
  private readonly extraHost: HTMLElement;
  private readonly seasonHost: HTMLElement;
  private readonly episodeHost: HTMLElement;
  private readonly footerHost: HTMLElement;
  private readonly backButton: HTMLButtonElement;
  private readonly favouriteButton: HTMLButtonElement;
  private readonly favouriteLabel: HTMLElement;
  private playButton: HTMLButtonElement | null = null;
  private playLabel: HTMLElement | null = null;
  private seasons: Season[] = [];
  private seasonId = 0;
  private seasonsLoaded = false;
  private loadingSeasons = false;
  private seasonsError: string | null = null;
  private controller: AbortController | null = null;
  private destroyed = false;
  private unsubscribeFavorites: (() => void) | null = null;
  private unsubscribeWatched: (() => void) | null = null;

  constructor(private readonly ctx: ScreenContext) {
    const raw = ctx.params.media;
    this.media = raw && typeof raw === 'object' ? parseMedia(raw) : null;
    this.section =
      typeof ctx.params.__section === 'string' && ctx.params.__section
        ? ctx.params.__section
        : this.media && this.media.kind === 'series'
          ? 'series'
          : 'movies';

    this.backButton = h(
      'button',
      {
        class: 'btn btn-icon detail-back',
        attrs: { type: 'button', 'aria-label': 'Back' },
        focusable: true,
      },
      icon('back')
    );
    this.backButton.addEventListener('click', () => this.ctx.router.back());

    this.infoHost = h('div', { class: 'detail-info' });
    this.actionHost = h('div', { class: 'detail-actions' });
    this.extraHost = h('div', { class: 'detail-extra' });
    this.seasonHost = h('div', { class: 'detail-seasons' });
    this.episodeHost = h('div', { class: 'episode-list' });
    this.footerHost = h('div', { class: 'detail-footer' });

    this.favouriteLabel = h('span', { text: 'Add to favourites' });
    this.favouriteButton = h(
      'button',
      {
        class: 'btn btn-secondary',
        attrs: { type: 'button', 'aria-label': 'Toggle favourite' },
        focusable: true,
      },
      [icon('heart'), this.favouriteLabel]
    );
    this.favouriteButton.addEventListener('click', () => this.toggleFavourite());

    this.el = h('section', { class: 'screen detail-screen' }, [
      this.backButton,
      this.buildBackdrop(),
      h('div', { class: 'detail-body' }, [
        h('div', { class: 'detail-top' }, [this.buildPoster(), this.infoHost]),
        this.actionHost,
        this.extraHost,
        this.seasonHost,
        this.episodeHost,
        this.footerHost,
      ]),
    ]);

    this.render();
    this.unsubscribeFavorites = ctx.favorites.onChange.on(() => this.updateFavourite());
    this.unsubscribeWatched = ctx.watched.onChange.on(() => {
      if (this.el.getAttribute('aria-hidden') === 'true') return;
      if (this.media && this.media.kind === 'series' && this.seasonsLoaded) {
        this.renderEpisodes(false);
      }
    });

    if (this.media && this.media.kind === 'series') this.loadSeasons();
  }

  initialFocus(): HTMLElement | null {
    return (
      this.playButton ||
      this.episodeHost.querySelector<HTMLElement>('[data-focusable]') ||
      this.backButton
    );
  }

  onShow(): void {
    this.updateFavourite();
    if (this.media && this.media.kind === 'series' && this.seasonsLoaded) {
      this.renderEpisodes(true);
    }
    observeImages(this.el);
  }

  destroy(): void {
    this.destroyed = true;
    this.controller?.abort();
    this.unsubscribeFavorites?.();
    this.unsubscribeWatched?.();
  }

  private buildBackdrop(): HTMLElement {
    const backdrop = h('div', { class: 'detail-backdrop', attrs: { 'aria-hidden': 'true' } });
    if (this.media && (this.media.cover || this.media.image)) {
      backdrop.appendChild(
        h('img', {
          class: 'detail-backdrop-img',
          attrs: { 'data-src': this.media.cover || this.media.image, alt: '', draggable: 'false' },
        })
      );
    }
    backdrop.appendChild(h('div', { class: 'detail-backdrop-shade' }));
    return backdrop;
  }

  private buildPoster(): HTMLElement {
    const poster = h('div', { class: 'detail-poster' });
    if (this.media && this.media.image) {
      poster.appendChild(
        h('img', {
          class: 'detail-poster-img',
          attrs: { 'data-src': this.media.image, alt: this.media.title, draggable: 'false' },
        })
      );
    } else {
      poster.appendChild(
        h('div', { class: 'poster-placeholder' }, [
          h('span', { class: 'poster-initials', text: initials(this.media ? this.media.title : 'C') }),
        ])
      );
    }
    return poster;
  }

  private render(): void {
    if (!this.media) {
      renderInto(this.infoHost, [
        statePanel({
          iconName: 'info',
          tone: 'error',
          title: 'Title unavailable',
          message: 'This entry could not be opened from the catalogue. Go back and try again.',
          actionLabel: 'Back',
          onAction: () => this.ctx.router.back(),
        }),
      ]);
      return;
    }

    const media = this.media;
    renderInto(this.infoHost, [this.buildSynopsis(media)]);
    renderInto(this.extraHost, [this.buildDetailsCard()]);
    this.renderActions();

    if (media.kind === 'series') {
      this.seasonHost.classList.remove('is-hidden');
      this.episodeHost.classList.remove('is-hidden');
      renderInto(this.episodeHost, [
        h('div', { class: 'spinner-wrap' }, [
          h('span', { class: 'spinner' }),
          h('span', { class: 'spinner-label', text: 'Loading seasons…' }),
        ]),
      ]);
      renderInto(this.footerHost, []);
    } else {
      this.seasonHost.classList.add('is-hidden');
      this.episodeHost.classList.add('is-hidden');
      this.renderMovieSources();
    }
    observeImages(this.el);
  }

  /**
   * The top of the detail screen carries the poster and the synopsis only. Everything else
   * (title, classification, metrics, genres, countries, rating) lives in the Details card.
   */
  private buildSynopsis(media: Media): HTMLElement {
    const story = synopsisFor(media.description);
    const text = story
      ? h('p', { class: 'detail-synopsis-text', text: story, attrs: { dir: 'auto' } })
      : h('p', {
          class: 'detail-synopsis-text is-empty',
          text: 'No synopsis was provided for this title.',
          attrs: { dir: 'auto' },
        });
    return h('section', { class: 'detail-synopsis', attrs: { dir: 'rtl' } }, [
      h('h2', { class: 'detail-synopsis-title', text: 'خلاصه' }),
      text,
    ]);
  }

  private buildDetailsCard(): HTMLElement {
    const media = this.media;
    if (!media) return h('div');
    const parsed = parseDescription(media.description);
    const rows: HTMLElement[] = [];
    const addRow = (label: string, value: string, wide = false): void => {
      if (!value) return;
      rows.push(
        h('div', { class: `detail-row${wide ? ' detail-row-wide' : ''}` }, [
          h('span', { class: 'detail-row-label', text: label }),
          h('span', { class: 'detail-row-value', text: value, attrs: { dir: 'auto' } }),
        ])
      );
    };
    rows.push(
      h('div', { class: 'detail-row detail-row-wide' }, [
        h('span', { class: 'detail-row-label', text: 'Title' }),
        h('span', {
          class: 'detail-row-value detail-row-title',
          text: media.title,
          attrs: { dir: 'auto' },
        }),
      ])
    );
    addRow('Persian title', persianTitleFor(parsed, media.title));
    addRow('Original title', originalTitleFor(parsed, media.title));
    addRow('Type', typeLabel(media));
    addRow('Year', media.year ? String(media.year) : '');
    addRow('Release date', releaseDateFor(parsed, media.year));
    addRow('Duration', media.duration || '');
    addRow('IMDb', media.imdb > 0 ? formatScore(media.imdb) : '');
    addRow('Rating', media.rating > 0 ? formatScore(media.rating) : '');
    addRow('Genres', genreList(media));
    addRow('Country', countryList(media));
    addRow('Language', parsed.language);
    addRow('Age rating', media.classification || parsed.ageRating);
    addRow('Director', parsed.director);
    addRow('Cast', castList(parsed), true);
    addRow('Network', parsed.network);
    addRow('Status', parsed.status);
    addRow('Episodes', parsed.episodeCount);
    addRow('Streams', media.kind === 'series' ? 'Available per episode' : `${media.sources.length} available`);
    return h('section', { class: 'detail-card' }, [
      h('h2', { class: 'detail-card-title', text: 'Details' }),
      h('div', { class: 'detail-rows' }, rows),
    ]);
  }

  private renderActions(): void {
    const media = this.media;
    if (!media) return;
    const actions: HTMLElement[] = [];

    const play = h(
      'button',
      {
        class: 'btn btn-primary',
        attrs: { type: 'button' },
        focusable: true,
      },
      [icon('play'), h('span', { text: media.kind === 'series' ? 'Play next episode' : 'Play' })]
    );
    play.addEventListener('click', () => this.playPrimary());
    this.playLabel = play.querySelector<HTMLElement>('span');
    actions.push(play);
    this.playButton = play;

    if (media.sources.some((source) => isTrailerSource(source))) {
      actions.push(
        button('Trailer', {
          variant: 'secondary',
          iconName: 'film',
          onSelect: () => {
            const trailer = media.sources.find((source) => isTrailerSource(source));
            if (trailer) this.playRequest(this.movieRequest(media, trailer));
          },
        })
      );
    }

    actions.push(this.favouriteButton);
    for (const action of actions) this.actionHost.appendChild(action);

    if (media.kind === 'movie') {
      const best = pickBestSource(media.sources);
      if (best) {
        const point = this.ctx.resume.get(resumeKey(media.kind, media.id, best.id, best.url));
        if (point) {
          const hint = h('span', {
            class: 'detail-resume-hint',
            text: `Resume at ${formatTime(point.position)}`,
          });
          this.actionHost.appendChild(hint);
        }
      }
    }
    this.updateFavourite();
  }

  private updateFavourite(): void {
    if (!this.media) return;
    const active = this.ctx.favorites.has(this.media.kind, this.media.id);
    this.favouriteButton.classList.toggle('is-active', active);
    this.favouriteButton.setAttribute('aria-pressed', active ? 'true' : 'false');
    this.favouriteButton.setAttribute(
      'aria-label',
      active ? 'Remove from favourites' : 'Add to favourites'
    );
    this.favouriteLabel.textContent = active ? 'In favourites' : 'Add to favourites';
    this.favouriteButton.classList.toggle('btn-primary', active);
    this.favouriteButton.classList.toggle('btn-secondary', !active);
  }

  private toggleFavourite(): void {
    if (!this.media) return;
    const added = this.ctx.favorites.toggle(this.media);
    this.ctx.toast(
      added ? 'Added to favourites' : 'Removed from favourites',
      added ? 'success' : 'info',
      2200
    );
    this.updateFavourite();
  }

  private renderMovieSources(): void {
    const media = this.media;
    if (!media) return;
    const sources = sortSources(media.sources);
    if (!sources.length) {
      renderInto(this.footerHost, [
        statePanel({
          iconName: 'info',
          tone: 'neutral',
          title: 'No stream available',
          message: 'The API did not return a playable source for this title.',
        }),
      ]);
      return;
    }
    const nodes: HTMLElement[] = [];
    for (const source of sources) {
      nodes.push(
        sourceQualityChip(source, () => this.playRequest(this.movieRequest(media, source)))
      );
    }
    renderInto(this.footerHost, [
      h('section', { class: 'detail-card' }, [
        h('h2', { class: 'detail-card-title', text: 'Available streams' }),
        h('p', {
          class: 'detail-card-note',
          text: 'Each quality is a separate file. The player can switch without leaving playback.',
        }),
        chipRail(nodes, 'source-rail'),
        h('p', {
          class: 'detail-card-note',
          text: 'Subtitle languages depend on the tracks embedded in the file; the TV shows them in the player menu.',
        }),
      ]),
    ]);
  }

  private renderSeriesSources(): void {
    const media = this.media;
    if (!media) return;
    const episodes = this.flatEpisodes();
    const total = episodes.length;
    const watched = episodes.filter((entry) =>
      this.ctx.watched.has(media.id, entry.season.id, entry.episode.id)
    ).length;
    const current = this.seasons.find((season) => season.id === this.seasonId);
    renderInto(this.footerHost, [
      h('section', { class: 'detail-card' }, [
        h('h2', { class: 'detail-card-title', text: 'Series progress' }),
        h('p', {
          class: 'detail-card-note',
          text: `${watched} of ${total} episodes marked watched${current ? ` · ${current.title}` : ''}.`,
        }),
      ]),
    ]);
  }

  private renderSeasonRail(): void {
    const media = this.media;
    if (!media) return;
    if (!this.seasons.length) {
      renderInto(this.seasonHost, []);
      return;
    }
    const nodes: HTMLElement[] = [];
    for (const season of this.seasons) {
      const node = chip(season.title, {
        active: season.id === this.seasonId,
        onSelect: () => this.selectSeason(season.id),
      });
      node.dataset.seasonId = String(season.id);
      nodes.push(node);
    }
    renderInto(this.seasonHost, [
      h('div', { class: 'detail-season-head' }, [
        h('h2', { class: 'detail-card-title', text: 'Seasons' }),
        h('span', { class: 'muted', text: `${this.seasons.length} total` }),
      ]),
      chipRail(nodes, 'season-rail'),
    ]);
  }

  private selectSeason(seasonId: number): void {
    if (this.seasonId === seasonId) return;
    this.seasonId = seasonId;
    for (const node of Array.from(this.seasonHost.querySelectorAll<HTMLElement>('[data-season-id]'))) {
      node.classList.toggle('is-active', node.dataset.seasonId === String(seasonId));
      node.setAttribute('aria-pressed', node.dataset.seasonId === String(seasonId) ? 'true' : 'false');
    }
    this.renderEpisodes(false);
    const first = this.episodeHost.querySelector<HTMLElement>('[data-focusable]');
    if (first) this.ctx.focus.focus(first);
    this.renderSeriesSources();
  }

  private renderEpisodes(preserveFocus: boolean): void {
    const media = this.media;
    if (!media) return;
    const activeId = preserveFocus
      ? (document.activeElement as HTMLElement | null)?.dataset.episodeId
      : undefined;
    const season = this.seasons.find((entry) => entry.id === this.seasonId);
    if (!season) {
      renderInto(this.episodeHost, [
        statePanel({
          iconName: 'info',
          title: 'No episodes',
          message: 'This season does not list any episodes.',
        }),
      ]);
      return;
    }
    const rows: HTMLElement[] = [];
    const seasonIndex = this.seasons.indexOf(season);
    season.episodes.forEach((episode, index) => {
      rows.push(this.episodeRow(season, seasonIndex, episode, index));
    });
    renderInto(this.episodeHost, [
      h('div', { class: 'episode-head' }, [
        h('h2', { class: 'detail-card-title', text: season.title }),
        h('span', { class: 'muted', text: `${season.episodes.length} episodes` }),
      ]),
      h('div', { class: 'episode-rows' }, rows),
    ]);
    this.renderSeriesSources();
    this.updatePlayLabel();
    if (activeId) {
      const target = this.episodeHost.querySelector<HTMLElement>(
        `[data-episode-id="${activeId}"]`
      );
      if (target) this.ctx.focus.focus(target, false);
    }
  }

  private episodeRow(season: Season, seasonIndex: number, episode: Episode, index: number): HTMLElement {
    const media = this.media;
    if (!media) return h('div');
    const watched = this.ctx.watched.has(media.id, season.id, episode.id);
    const hasSource = Boolean(pickBestSource(episode.sources));
    const row = h(
      'button',
      {
        class: `episode-row${watched ? ' is-watched' : ''}${hasSource ? '' : ' is-disabled'}`,
        attrs: {
          type: 'button',
          'aria-label': `${season.title} ${episode.title}${watched ? ', watched' : ''}`,
          'data-disabled': hasSource ? undefined : 'true',
        },
        dataset: { episodeId: String(episode.id) },
      },
      [
        h('span', { class: 'episode-number', text: String(index + 1).padStart(2, '0') }),
        h('span', { class: 'episode-body' }, [
          h('span', { class: 'episode-title', text: episode.title }),
          h('span', { class: 'episode-meta' }, [
            episode.duration ? h('span', { text: episode.duration }) : null,
            watched ? h('span', { class: 'episode-watched' }, [icon('check-circle', 'icon icon-sm'), h('span', { text: 'Watched' })]) : null,
            !hasSource ? h('span', { class: 'episode-nowatch', text: 'No stream' }) : null,
            episode.sources.length
              ? h('span', { text: `${episode.sources.length} stream${episode.sources.length === 1 ? '' : 's'}` })
              : null,
          ]),
          episode.description
            ? h('span', { class: 'episode-description', text: episode.description })
            : null,
        ]),
        h('span', { class: 'episode-play' }, icon('play')),
      ]
    );
    if (hasSource) {
      row.setAttribute('data-focusable', 'true');
      row.addEventListener('click', () => this.playEpisode(season, seasonIndex, episode, index));
    }
    return row;
  }

  private updatePlayLabel(): void {
    if (!this.playLabel) return;
    const media = this.media;
    if (media && media.kind === 'series') {
      this.playLabel.textContent = this.findNextEpisode() ? 'Play next episode' : 'Play first episode';
    }
  }

  private async loadSeasons(): Promise<void> {
    const media = this.media;
    if (!media) return;
    this.loadingSeasons = true;
    this.seasonsError = null;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.renderEpisodesLoading();
    try {
      const seasons = await this.ctx.api.seasons(media.id, { signal: controller.signal });
      if (this.destroyed) return;
      this.seasons = seasons;
      this.seasonsLoaded = true;
      this.loadingSeasons = false;
      if (!this.seasonId || !seasons.some((season) => season.id === this.seasonId)) {
        const target = this.findNextEpisode();
        this.seasonId = target ? target.season.id : seasons.length ? seasons[0].id : 0;
      }
      if (!seasons.length) {
        renderInto(this.seasonHost, []);
        renderInto(this.episodeHost, [
          statePanel({
            iconName: 'info',
            title: 'No seasons listed',
            message: 'The API returned this series without seasons or episodes.',
          }),
        ]);
        this.renderSeriesSources();
        return;
      }
      this.renderSeasonRail();
      this.renderEpisodes(false);
      this.updatePlayLabel();
    } catch (error) {
      if (this.destroyed) return;
      if (error instanceof ApiError && error.kind === 'aborted') return;
      this.loadingSeasons = false;
      this.seasonsError = userMessageFor(error);
      renderInto(this.seasonHost, []);
      renderInto(this.episodeHost, [
        statePanel({
          iconName: 'info',
          tone: 'error',
          title: 'Could not load episodes',
          message: this.seasonsError,
          actionLabel: 'Retry',
          onAction: () => this.loadSeasons(),
        }),
      ]);
      console.warn('[detail] seasons failed', error);
    }
  }

  private renderEpisodesLoading(): void {
    renderInto(this.seasonHost, [
      h('div', { class: 'skeleton skeleton-line skeleton-title' }),
    ]);
    renderInto(this.episodeHost, [
      h('div', { class: 'episode-rows' }, [
        h('div', { class: 'skeleton skeleton-episode' }),
        h('div', { class: 'skeleton skeleton-episode' }),
        h('div', { class: 'skeleton skeleton-episode' }),
      ]),
    ]);
  }

  private playPrimary(): void {
    const media = this.media;
    if (!media) return;
    if (media.kind === 'movie') {
      const source = pickBestSource(media.sources);
      if (!source) {
        this.ctx.toast('No playable source is listed for this title.', 'error');
        return;
      }
      this.playRequest(this.movieRequest(media, source));
      return;
    }
    if (!this.seasonsLoaded) {
      this.ctx.toast('Episodes are still loading.', 'info', 1800);
      return;
    }
    const next = this.findNextEpisode();
    if (!next) {
      this.ctx.toast('No playable episode was found for this series.', 'error');
      return;
    }
    this.playEpisode(next.season, next.seasonIndex, next.episode, next.episodeIndex);
  }

  private playEpisode(season: Season, seasonIndex: number, episode: Episode, episodeIndex: number): void {
    const media = this.media;
    if (!media) return;
    const source = pickBestSource(episode.sources);
    if (!source) {
      this.ctx.toast('This episode has no playable stream.', 'error');
      return;
    }
    const request = this.episodeRequest(seasonIndex, episodeIndex);
    if (request) this.playRequest(request);
  }

  private movieRequest(media: Media, source: Source): PlaybackRequest {
    return {
      media,
      source,
      sources: sortSources(media.sources),
      mode: 'movie',
      title: media.title,
      subtitle: media.year ? `${media.year} · ${typeLabel(media)}` : typeLabel(media),
    };
  }

  private episodeRequest(
    seasonIndex: number,
    episodeIndex: number,
    withNext = true
  ): PlaybackRequest | null {
    const media = this.media;
    const season = this.seasons[seasonIndex];
    if (!media || !season) return null;
    const episode = season.episodes[episodeIndex];
    if (!episode) return null;
    const source = pickBestSource(episode.sources);
    if (!source) return null;
    return {
      media,
      source,
      sources: sortSources(episode.sources),
      mode: 'episode',
      title: media.title,
      subtitle: `${season.title} · ${episode.title}`,
      seasonId: season.id,
      seasonTitle: season.title,
      episodeId: episode.id,
      episodeTitle: episode.title,
      next: withNext ? () => this.nextAfter(seasonIndex, episodeIndex) : undefined,
    };
  }

  private nextAfter(seasonIndex: number, episodeIndex: number): PlaybackRequest | null {
    const season = this.seasons[seasonIndex];
    if (!season) return null;
    if (episodeIndex + 1 < season.episodes.length) {
      return this.episodeRequest(seasonIndex, episodeIndex + 1, true);
    }
    for (let index = seasonIndex + 1; index < this.seasons.length; index += 1) {
      if (this.seasons[index].episodes.length) return this.episodeRequest(index, 0, true);
    }
    return null;
  }

  private findNextEpisode(): {
    season: Season;
    seasonIndex: number;
    episode: Episode;
    episodeIndex: number;
  } | null {
    const media = this.media;
    if (!media) return null;
    for (let seasonIndex = 0; seasonIndex < this.seasons.length; seasonIndex += 1) {
      const season = this.seasons[seasonIndex];
      for (let episodeIndex = 0; episodeIndex < season.episodes.length; episodeIndex += 1) {
        const episode = season.episodes[episodeIndex];
        if (this.ctx.watched.has(media.id, season.id, episode.id)) continue;
        if (!pickBestSource(episode.sources)) continue;
        return { season, seasonIndex, episode, episodeIndex };
      }
    }
    return null;
  }

  private flatEpisodes(): Array<{ season: Season; episode: Episode }> {
    const result: Array<{ season: Season; episode: Episode }> = [];
    for (const season of this.seasons) {
      for (const episode of season.episodes) result.push({ season, episode });
    }
    return result;
  }

  private playRequest(request: PlaybackRequest): void {
    this.ctx.router.push('player', { request, __section: this.section });
  }
}
