import { Child, append, clear, h, icon } from '../core/dom';
import { Media, Source, sourceLabel } from '../data/models';
import { synopsisFor } from '../data/description';
import { observeImages } from '../data/images';

export function formatScore(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  return value.toFixed(1).replace(/\.0$/, '.0');
}

export function mediaMeta(media: Media): string[] {
  const parts: string[] = [];
  if (media.year > 0) parts.push(String(media.year));
  if (media.duration) parts.push(media.duration);
  if (media.imdb > 0) parts.push(`IMDb ${formatScore(media.imdb)}`);
  if (media.rating > 0 && Math.abs(media.rating - media.imdb) > 0.05) {
    parts.push(`Rating ${formatScore(media.rating)}`);
  }
  if (media.classification) parts.push(media.classification);
  return parts;
}

export function typeLabel(media: Media): string {
  return media.kind === 'series' ? 'Series' : 'Movie';
}

export function initials(title: string): string {
  const words = title.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
  const letters = words.slice(0, 2).map((word) => word.charAt(0).toUpperCase());
  return letters.join('') || 'C';
}

export function mediaSearchText(media: Media): string {
  return [media.title, media.description, media.genres.map((genre) => genre.title).join(' ')]
    .join(' ')
    .toLowerCase();
}

export function posterCard(media: Media, onActivate: (media: Media) => void): HTMLElement {
  const meta = mediaMeta(media);
  const card = h('article', {
    class: 'poster-card',
    attrs: {
      role: 'button',
      'aria-label': `${media.title}. ${typeLabel(media)}${meta.length ? `. ${meta.join(', ')}` : ''}`,
    },
    dataset: { mediaKey: `${media.kind}:${media.id}` },
    focusable: true,
  });
  const frame = h('div', { class: 'poster-frame' });
  frame.appendChild(
    h('div', { class: 'poster-placeholder', attrs: { 'aria-hidden': 'true' } }, [
      h('span', { class: 'poster-initials', text: initials(media.title) }),
    ])
  );
  if (media.image) {
    const img = h('img', {
      class: 'poster-img',
      attrs: {
        'data-src': media.image,
        alt: '',
        draggable: 'false',
      },
    });
    frame.appendChild(img);
  }
  frame.appendChild(h('span', { class: 'badge badge-kind', text: typeLabel(media) }));
  if (media.imdb > 0) {
    frame.appendChild(
      h('span', { class: 'badge badge-imdb' }, [
        icon('star', 'icon icon-xs'),
        h('span', { text: formatScore(media.imdb) }),
      ])
    );
  }
  const hover = h('span', { class: 'poster-action', attrs: { 'aria-hidden': 'true' } }, icon('play'));
  frame.appendChild(hover);

  const title = h('div', { class: 'poster-title', text: media.title });
  const metaRow = h('div', { class: 'poster-meta' });
  if (media.year) metaRow.appendChild(h('span', { text: String(media.year) }));
  if (media.duration) metaRow.appendChild(h('span', { text: media.duration }));
  if (!media.year && !media.duration) {
    metaRow.appendChild(h('span', { text: media.genres.map((genre) => genre.title).join(' · ') }));
  }

  card.appendChild(frame);
  card.appendChild(title);
  card.appendChild(metaRow);
  card.addEventListener('click', () => onActivate(media));
  return card;
}

export function skeletonCard(): HTMLElement {
  return h('div', { class: 'poster-card skeleton-card', attrs: { 'aria-hidden': 'true' } }, [
    h('div', { class: 'poster-frame skeleton' }),
    h('div', { class: 'skeleton skeleton-line skeleton-title' }),
    h('div', { class: 'skeleton skeleton-line skeleton-meta' }),
  ]);
}

export function skeletonGrid(count = 12): HTMLElement {
  const grid = h('div', { class: 'poster-grid' });
  for (let index = 0; index < count; index += 1) grid.appendChild(skeletonCard());
  return grid;
}

export function posterGrid(media: Media[], onActivate: (media: Media) => void): HTMLElement {
  const grid = h('div', { class: 'poster-grid' });
  for (const item of media) grid.appendChild(posterCard(item, onActivate));
  return grid;
}

export function chip(
  label: string,
  options: { active?: boolean; onSelect?: () => void; dataset?: Record<string, string> } = {}
): HTMLButtonElement {
  const node = h('button', {
    class: `chip${options.active ? ' is-active' : ''}`,
    text: label,
    attrs: { type: 'button', 'aria-pressed': options.active ? 'true' : 'false' },
    focusable: true,
  });
  if (options.dataset) {
    for (const [key, value] of Object.entries(options.dataset)) node.dataset[key] = value;
  }
  if (options.onSelect) node.addEventListener('click', options.onSelect);
  return node;
}

export function chipRail(children: Child[], className = ''): HTMLElement {
  return h('div', { class: `rail ${className}`.trim() }, children);
}

export function button(
  label: string,
  options: {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    iconName?: string;
    onSelect: () => void;
    ariaLabel?: string;
  }
): HTMLButtonElement {
  const variant = options.variant || 'secondary';
  const node = h(
    'button',
    {
      class: `btn btn-${variant}`,
      attrs: {
        type: 'button',
        'aria-label': options.ariaLabel || label,
      },
      focusable: true,
    },
    [
      options.iconName ? icon(options.iconName, 'icon') : null,
      h('span', { text: label }),
    ]
  );
  node.addEventListener('click', options.onSelect);
  return node;
}

export function iconButton(
  label: string,
  iconName: string,
  onSelect: () => void,
  className = ''
): HTMLButtonElement {
  const node = h(
    'button',
    {
      class: `btn btn-icon ${className}`.trim(),
      attrs: { type: 'button', 'aria-label': label, title: label },
      focusable: true,
    },
    icon(iconName)
  );
  node.addEventListener('click', onSelect);
  return node;
}

export function spinner(label = 'Loading'): HTMLElement {
  return h('div', { class: 'spinner-wrap', attrs: { role: 'status', 'aria-label': label } }, [
    h('span', { class: 'spinner' }),
    h('span', { class: 'spinner-label', text: label }),
  ]);
}

export function statePanel(options: {
  iconName?: string;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'neutral' | 'error';
}): HTMLElement {
  const panel = h('div', {
    class: `state-panel state-${options.tone || 'neutral'}`,
    attrs: { role: 'status' },
  });
  panel.appendChild(h('div', { class: 'state-icon' }, icon(options.iconName || 'info')));
  panel.appendChild(h('h2', { class: 'state-title', text: options.title }));
  if (options.message) panel.appendChild(h('p', { class: 'state-message', text: options.message }));
  if (options.actionLabel && options.onAction) {
    panel.appendChild(button(options.actionLabel, { variant: 'primary', onSelect: options.onAction }));
  }
  return panel;
}

export function sectionHead(
  title: string,
  options: { subtitle?: string; actions?: Child[] } = {}
): HTMLElement {
  const head = h('div', { class: 'section-head' }, [
    h('div', { class: 'section-title-wrap' }, [
      h('h2', { class: 'section-title', text: title }),
      options.subtitle ? h('p', { class: 'section-subtitle', text: options.subtitle }) : null,
    ]),
    options.actions ? h('div', { class: 'section-actions' }, options.actions) : null,
  ]);
  return head;
}

export function hero(media: Media, options: {
  onPrimary: () => void;
  primaryLabel: string;
  onDetails: () => void;
  onTrailer?: () => void;
}): HTMLElement {
  const node = h('section', { class: 'hero' });
  if (media.cover || media.image) {
    node.appendChild(
      h('img', {
        class: 'hero-bg',
        attrs: { 'data-src': media.cover || media.image, alt: '', draggable: 'false' },
      })
    );
  }
  node.appendChild(h('div', { class: 'hero-shade' }));
  const meta = mediaMeta(media);
  const content = h('div', { class: 'hero-content' }, [
    h('div', { class: 'hero-kicker' }, [
      h('span', { class: 'hero-kicker-dot' }),
      h('span', { text: `Featured ${media.kind === 'series' ? 'series' : 'movie'}` }),
    ]),
    h('h1', { class: 'hero-title', text: media.title }),
    meta.length ? h('div', { class: 'hero-meta', text: meta.join('  ·  ') }) : null,
    media.genres.length
      ? h('div', { class: 'hero-genres', text: media.genres.map((genre) => genre.title).join(' · ') })
      : null,
    media.description
      ? h('p', { class: 'hero-description', text: synopsisFor(media.description), attrs: { dir: 'auto' } })
      : null,
    h('div', { class: 'hero-actions' }, [
      button(options.primaryLabel, {
        variant: 'primary',
        iconName: media.kind === 'movie' ? 'play' : 'series',
        onSelect: options.onPrimary,
      }),
      button('Details', { variant: 'secondary', iconName: 'info', onSelect: options.onDetails }),
      options.onTrailer
        ? button('Trailer', { variant: 'ghost', iconName: 'film', onSelect: options.onTrailer })
        : null,
    ]),
  ]);
  node.appendChild(content);
  return node;
}

export function sourceQualityChip(
  source: Source,
  onSelect: () => void,
  active = false
): HTMLButtonElement {
  return chip(sourceLabel(source), { active, onSelect });
}

export function renderInto(root: HTMLElement, children: Child | Child[]): void {
  clear(root);
  append(root, children);
  observeImages(root);
}

export function genreList(media: Media): string {
  return media.genres.map((genre) => genre.title).join(' · ');
}

export function countryList(media: Media): string {
  return media.countries.map((country) => country.title).join(' · ');
}
