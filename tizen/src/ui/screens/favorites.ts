import { Screen, ScreenContext } from '../../core/context';
import { h, icon } from '../../core/dom';
import { Media } from '../../data/models';
import { synopsisFor } from '../../data/description';
import { observeImages } from '../../data/images';
import {
  button,
  formatScore,
  initials,
  mediaMeta,
  renderInto,
  statePanel,
  typeLabel,
} from '../components';

export class FavoritesScreen implements Screen {
  readonly el: HTMLElement;
  private readonly listHost: HTMLElement;
  private readonly countLabel: HTMLElement;
  private readonly clearButton: HTMLButtonElement;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly ctx: ScreenContext) {
    this.listHost = h('div', { class: 'favorites-list' });
    this.countLabel = h('span', { class: 'catalog-count' });
    this.clearButton = button('Clear all', {
      variant: 'danger',
      iconName: 'trash',
      onSelect: () => this.confirmClear(),
    });

    this.el = h('section', { class: 'screen favorites-screen' }, [
      h('header', { class: 'screen-head' }, [
        h('div', { class: 'screen-heading' }, [
          h('p', { class: 'eyebrow', text: 'Your library' }),
          h('h1', { class: 'screen-title', text: 'Favourites' }),
          h('p', {
            class: 'screen-subtitle',
            text: 'Saved titles stay on this TV across restarts. Select one to open its details.',
          }),
        ]),
        h('div', { class: 'screen-actions' }, [this.countLabel, this.clearButton]),
      ]),
      this.listHost,
    ]);

    this.render();
    this.unsubscribe = ctx.favorites.onChange.on(() => this.render());
  }

  initialFocus(): HTMLElement | null {
    return this.listHost.querySelector<HTMLElement>('[data-focusable]');
  }

  onShow(): void {
    this.render();
    observeImages(this.el);
  }

  destroy(): void {
    this.unsubscribe?.();
  }

  private render(): void {
    const items = this.ctx.favorites.list();
    this.countLabel.textContent = `${items.length} saved`;
    this.clearButton.style.display = items.length ? '' : 'none';
    if (!items.length) {
      renderInto(this.listHost, [
        statePanel({
          iconName: 'heart-outline',
          title: 'No favourites yet',
          message:
            'Open a movie or series and choose “Add to favourites”. They will appear here, ready to play.',
          actionLabel: 'Browse movies',
          onAction: () => this.ctx.router.reset('movies'),
        }),
      ]);
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const activeKey = active && this.el.contains(active) ? active.dataset.favoriteKey || '' : '';
    const rows: HTMLElement[] = [];
    items.forEach((media, index) => rows.push(this.row(media, index)));
    renderInto(this.listHost, [h('div', { class: 'favorite-rows' }, rows)]);
    if (activeKey) {
      for (const node of Array.from(
        this.listHost.querySelectorAll<HTMLElement>('[data-favorite-key]')
      )) {
        if (node.dataset.favoriteKey === activeKey) {
          this.ctx.focus.focus(node, false);
          break;
        }
      }
    }
    observeImages(this.listHost);
  }

  private row(media: Media, index: number): HTMLElement {
    const key = `${media.kind}:${media.id}`;
    const meta = mediaMeta(media);
    const row = h(
      'article',
      {
        class: 'favorite-row',
        attrs: {
          role: 'button',
          'aria-label': `${media.title}. ${typeLabel(media)}. Open details.`,
        },
        dataset: { favoriteKey: key, index: String(index) },
        focusable: true,
      },
      [
        h('div', { class: 'favorite-poster' }, [
          media.image
            ? h('img', {
                class: 'favorite-poster-img',
                attrs: { 'data-src': media.image, alt: '', draggable: 'false' },
              })
            : h('span', { class: 'poster-initials', text: initials(media.title) }),
        ]),
        h('div', { class: 'favorite-body' }, [
          h('div', { class: 'favorite-heading' }, [
            h('h2', { class: 'favorite-title', text: media.title }),
            h('span', { class: 'badge badge-kind', text: typeLabel(media) }),
            media.imdb > 0
              ? h('span', { class: 'badge badge-imdb' }, [
                  icon('star', 'icon icon-xs'),
                  h('span', { text: formatScore(media.imdb) }),
                ])
              : null,
          ]),
          meta.length ? h('p', { class: 'favorite-meta', text: meta.join('  ·  ') }) : null,
          media.description
            ? h('p', {
                class: 'favorite-description',
                text: synopsisFor(media.description),
                attrs: { dir: 'auto' },
              })
            : null,
          media.genres.length
            ? h('p', { class: 'favorite-genres', text: media.genres.map((genre) => genre.title).join(' · ') })
            : null,
        ]),
        h('div', { class: 'favorite-actions' }, [
          h(
            'button',
            {
              class: 'btn btn-icon favorite-remove',
              attrs: { type: 'button', 'aria-label': `Remove ${media.title} from favourites` },
              dataset: { removeKey: key },
              focusable: true,
            },
            icon('trash')
          ),
        ]),
      ]
    );
    (row.querySelector('.favorite-remove') as HTMLButtonElement).addEventListener(
      'click',
      (event) => {
        event.stopPropagation();
        this.ctx.favorites.remove(media.kind, media.id);
        this.ctx.toast('Removed from favourites', 'info', 2000);
        const next =
          this.listHost.querySelector<HTMLElement>('[data-favorite-key]') ||
          this.el.querySelector<HTMLElement>('[data-focusable]');
        if (next) this.ctx.focus.focus(next);
      }
    );
    row.addEventListener('click', () => {
      this.ctx.router.push('detail', { media, __section: 'favorites' });
    });
    return row;
  }

  private confirmClear(): void {
    this.ctx.modal
      .confirm({
        title: 'Clear all favourites?',
        message: 'This removes every saved title from this TV. Playback history is not affected.',
        confirmLabel: 'Clear all',
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) return;
        this.ctx.favorites.clear();
        this.ctx.toast('Favourites cleared', 'info', 2200);
        const next = this.el.querySelector<HTMLElement>('[data-focusable]');
        if (next) this.ctx.focus.focus(next);
      });
  }
}
