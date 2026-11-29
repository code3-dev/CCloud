import { Screen, ScreenContext } from '../../core/context';
import { h, icon } from '../../core/dom';
import { isPrintableKey } from '../../core/keys';
import { ApiError, userMessageFor } from '../../data/api-client';
import { Media } from '../../data/models';
import { observeImages } from '../../data/images';
import {
  button,
  posterGrid,
  renderInto,
  skeletonGrid,
  statePanel,
} from '../components';

type LayoutName = 'en' | 'fa';

interface KeySpec {
  key: string;
  label: string;
  char?: string;
  kind?: 'char' | 'space' | 'backspace' | 'clear' | 'caps';
  wide?: boolean;
}

const EN_ROWS: KeySpec[][] = [
  '1234567890'.split('').map((char) => ({ key: `key-${char}`, label: char, char })),
  'qwertyuiop'.split('').map((char) => ({ key: `key-${char}`, label: char, char })),
  'asdfghjkl'.split('').map((char) => ({ key: `key-${char}`, label: char, char })),
  [
    { key: 'caps', label: 'Aa', kind: 'caps' },
    ...'zxcvbnm'.split('').map((char) => ({ key: `key-${char}`, label: char, char })),
    { key: 'backspace', label: '⌫', kind: 'backspace' },
  ],
  [
    { key: 'clear', label: 'Clear', kind: 'clear' },
    { key: 'space', label: 'Space', kind: 'space', wide: true },
  ],
];

const FA_ROWS: KeySpec[][] = [
  'ابپتثجچحخ'.split('').map((char) => ({ key: `key-${char}`, label: char, char })),
  'دذرزژسشصض'.split('').map((char) => ({ key: `key-${char}`, label: char, char })),
  'طظعغفقکگل'.split('').map((char) => ({ key: `key-${char}`, label: char, char })),
  [
    ...'منوهی'.split('').map((char) => ({ key: `key-${char}`, label: char, char })),
    { key: 'backspace', label: '⌫', kind: 'backspace' },
  ],
  [
    { key: 'clear', label: 'پاک کردن', kind: 'clear' },
    { key: 'space', label: 'فاصله', kind: 'space', wide: true },
  ],
];

export class SearchScreen implements Screen {
  readonly el: HTMLElement;
  private query = '';
  private layout: LayoutName = 'en';
  private caps = false;
  private results: Media[] = [];
  private loading = false;
  private error: string | null = null;
  private searchedQuery = '';
  private requestToken = 0;
  private controller: AbortController | null = null;
  private debounceTimer = 0;
  private destroyed = false;
  private lastSearched: string | null = null;

  private readonly fieldText: HTMLElement;
  private readonly field: HTMLElement;
  private readonly keyboard: HTMLElement;
  private readonly status: HTMLElement;
  private readonly resultsHost: HTMLElement;
  private readonly tabs: HTMLElement;
  private readonly countLabel: HTMLElement;

  constructor(private readonly ctx: ScreenContext) {
    this.fieldText = h('span', { class: 'search-query' });
    this.field = h('div', { class: 'search-field', attrs: { role: 'searchbox', 'aria-label': 'Search text' } }, [
      icon('search', 'icon search-icon'),
      this.fieldText,
      h('span', { class: 'search-caret', attrs: { 'aria-hidden': 'true' } }),
    ]);
    this.keyboard = h('div', { class: 'keyboard' });
    this.status = h('div', { class: 'search-status', attrs: { 'aria-live': 'polite' } });
    this.resultsHost = h('div', { class: 'search-results' });
    this.tabs = h('div', { class: 'keyboard-tabs', attrs: { role: 'tablist' } });
    this.countLabel = h('span', { class: 'catalog-count' });

    const clearButton = h(
      'button',
      {
        class: 'btn btn-icon search-clear',
        attrs: { type: 'button', 'aria-label': 'Clear search' },
        focusable: true,
      },
      icon('close')
    );
    clearButton.addEventListener('click', () => this.clearQuery());

    const searchButton = button('Search', {
      variant: 'primary',
      iconName: 'search',
      onSelect: () => this.runSearch(true),
    });

    this.el = h('section', { class: 'screen search-screen' }, [
      h('header', { class: 'screen-head' }, [
        h('div', { class: 'screen-heading' }, [
          h('p', { class: 'eyebrow', text: 'Find something to watch' }),
          h('h1', { class: 'screen-title', text: 'Search' }),
          h('p', {
            class: 'screen-subtitle',
            text: 'Search the whole catalogue by title. Use the remote keyboard or a USB keyboard.',
          }),
        ]),
        h('div', { class: 'screen-actions' }, [this.countLabel]),
      ]),
      h('div', { class: 'search-bar' }, [this.field, clearButton, searchButton]),
      h('div', { class: 'keyboard-panel' }, [
        this.tabs,
        this.keyboard,
        h('p', {
          class: 'keyboard-hint',
          text: 'Remote: move with arrows, press OK to type. USB keyboard: type directly, Backspace deletes.',
        }),
      ]),
      this.status,
      this.resultsHost,
    ]);

    this.renderTabs();
    this.renderKeyboard();
    this.updateField();
    this.showInitialState();
  }

  initialFocus(): HTMLElement | null {
    return (
      this.tabs.querySelector<HTMLElement>('[data-focusable]') ||
      this.keyboard.querySelector<HTMLElement>('[data-focusable]')
    );
  }

  onShow(): void {
    observeImages(this.el);
  }

  onKey(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.keyCode === 8) {
      if (!this.query) return false;
      this.backspace();
      return true;
    }
    if (event.key === 'Escape') {
      if (!this.query) return false;
      this.clearQuery();
      return true;
    }
    if (event.keyCode === 13) return false;
    if (isPrintableKey(event)) {
      const char = event.key;
      if (char.length === 1) {
        this.append(char);
        return true;
      }
    }
    return false;
  }

  destroy(): void {
    this.destroyed = true;
    this.requestToken += 1;
    this.controller?.abort();
    window.clearTimeout(this.debounceTimer);
  }

  private renderTabs(): void {
    const makeTab = (name: LayoutName, label: string): HTMLButtonElement => {
      const node = h('button', {
        class: `keyboard-tab${this.layout === name ? ' is-active' : ''}`,
        text: label,
        attrs: { type: 'button', role: 'tab', 'aria-selected': this.layout === name ? 'true' : 'false' },
        dataset: { layout: name },
        focusable: true,
      });
      node.addEventListener('click', () => this.setLayout(name));
      return node;
    };
    renderInto(this.tabs, [makeTab('en', 'English'), makeTab('fa', 'فارسی')]);
  }

  private setLayout(name: LayoutName): void {
    if (this.layout === name) return;
    this.layout = name;
    this.renderTabs();
    this.renderKeyboard();
    const tab = this.tabs.querySelector<HTMLElement>(`[data-layout="${name}"]`);
    if (tab) this.ctx.focus.focus(tab);
  }

  private renderKeyboard(focusKey?: string): void {
    const rows = this.layout === 'en' ? EN_ROWS : FA_ROWS;
    const container = h('div', { class: 'keyboard-rows' });
    for (const row of rows) {
      const rowNode = h('div', { class: `keyboard-row keyboard-row-${row.length}` });
      for (const spec of row) rowNode.appendChild(this.keyNode(spec));
      container.appendChild(rowNode);
    }
    renderInto(this.keyboard, [container]);
    if (focusKey) {
      const target = this.keyboard.querySelector<HTMLElement>(`[data-key="${focusKey}"]`);
      if (target) this.ctx.focus.focus(target);
    }
  }

  private keyNode(spec: KeySpec): HTMLButtonElement {
    const label =
      this.caps && spec.kind !== 'space' && spec.kind !== 'backspace' && spec.kind !== 'clear' && spec.kind !== 'caps'
        ? spec.label.toUpperCase()
        : spec.label;
    const node = h('button', {
      class: `key-btn${spec.wide ? ' key-wide' : ''}${
        spec.kind === 'backspace' || spec.kind === 'clear' ? ' key-special' : ''
      }${spec.kind === 'caps' && this.caps ? ' is-active' : ''}`,
      text: label,
      attrs: { type: 'button', 'aria-label': spec.kind === 'space' ? 'Space' : label },
      dataset: { key: spec.key },
      focusable: true,
    });
    node.addEventListener('click', () => {
      if (spec.kind === 'backspace') {
        this.backspace();
      } else if (spec.kind === 'clear') {
        this.clearQuery();
      } else if (spec.kind === 'caps') {
        this.caps = !this.caps;
        this.renderKeyboard('caps');
      } else if (spec.kind === 'space') {
        this.append(' ');
      } else if (spec.char) {
        this.append(this.caps && this.layout === 'en' ? spec.char.toUpperCase() : spec.char);
      }
    });
    return node;
  }

  private append(char: string): void {
    if (this.query.length >= 64) return;
    this.query += char;
    this.updateField();
    this.scheduleSearch();
  }

  private backspace(): void {
    if (!this.query) return;
    this.query = this.query.slice(0, -1);
    this.updateField();
    this.scheduleSearch();
  }

  private clearQuery(): void {
    this.query = '';
    this.updateField();
    this.scheduleSearch(true);
    const target = this.keyboard.querySelector<HTMLElement>('[data-focusable]');
    if (target) this.ctx.focus.focus(target);
  }

  private updateField(): void {
    this.fieldText.textContent = this.query;
    this.field.classList.toggle('is-empty', !this.query);
    this.field.classList.toggle('is-active', Boolean(this.query));
    if (!this.query) {
      this.fieldText.textContent = 'Type a title…';
    }
  }

  private scheduleSearch(immediate = false): void {
    window.clearTimeout(this.debounceTimer);
    const trimmed = this.query.trim();
    if (trimmed.length < 2) {
      this.controller?.abort();
      this.requestToken += 1;
      this.loading = false;
      this.error = null;
      this.results = [];
      this.searchedQuery = '';
      this.lastSearched = null;
      this.renderStatus();
      this.renderResults();
      return;
    }
    if (this.lastSearched === trimmed && (this.loading || this.results.length)) return;
    if (immediate) {
      this.runSearch(true);
      return;
    }
    this.debounceTimer = window.setTimeout(() => this.runSearch(false), 400);
  }

  private async runSearch(immediate: boolean): Promise<void> {
    window.clearTimeout(this.debounceTimer);
    const trimmed = this.query.trim();
    if (trimmed.length < 2) {
      this.scheduleSearch(true);
      return;
    }
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.requestToken += 1;
    const token = this.requestToken;
    this.loading = true;
    this.error = null;
    this.searchedQuery = trimmed;
    this.renderStatus();
    if (immediate) this.renderResults(true);
    try {
      const result = await this.ctx.api.search(trimmed, { signal: controller.signal });
      if (this.destroyed || token !== this.requestToken) return;
      this.loading = false;
      this.results = result.posters;
      this.lastSearched = trimmed;
      this.renderStatus();
      this.renderResults();
    } catch (error) {
      if (this.destroyed || token !== this.requestToken) return;
      if (error instanceof ApiError && error.kind === 'aborted') return;
      this.loading = false;
      this.error = userMessageFor(error);
      this.results = [];
      this.renderStatus();
      this.renderResults();
      console.warn('[search] failed', error);
    }
  }

  private renderStatus(): void {
    if (this.loading) {
      renderInto(this.status, [
        h('div', { class: 'search-loading' }, [
          h('span', { class: 'spinner small' }),
          h('span', { text: `Searching for “${this.searchedQuery}”…` }),
        ]),
      ]);
      this.countLabel.textContent = '';
      return;
    }
    if (this.error) {
      this.countLabel.textContent = '';
      renderInto(this.status, [
        statePanel({
          iconName: 'info',
          tone: 'error',
          title: 'Search failed',
          message: this.error,
          actionLabel: 'Retry',
          onAction: () => this.runSearch(true),
        }),
      ]);
      return;
    }
    if (this.searchedQuery && this.lastSearched) {
      this.countLabel.textContent = `${this.results.length} result${
        this.results.length === 1 ? '' : 's'
      }`;
    } else {
      this.countLabel.textContent = '';
    }
    renderInto(this.status, []);
  }

  private renderResults(loading = false): void {
    if (loading) {
      renderInto(this.resultsHost, [skeletonGrid(12)]);
      return;
    }
    if (this.error) {
      renderInto(this.resultsHost, []);
      return;
    }
    if (!this.query.trim() || this.query.trim().length < 2) {
      this.showInitialState();
      return;
    }
    if (!this.searchedQuery || !this.lastSearched) {
      renderInto(this.resultsHost, []);
      return;
    }
    if (!this.results.length) {
      renderInto(this.resultsHost, [
        statePanel({
          iconName: 'search',
          title: 'No matches',
          message: `Nothing in the catalogue matches “${this.searchedQuery}”. Try a shorter title or check the spelling.`,
        }),
      ]);
      return;
    }
    const grid = posterGrid(this.results, (media) => this.openDetail(media));
    renderInto(this.resultsHost, [grid]);
  }

  private showInitialState(): void {
    this.countLabel.textContent = '';
    renderInto(this.status, []);
    renderInto(this.resultsHost, [
      statePanel({
        iconName: 'search',
        title: 'Search the catalogue',
        message: 'Type at least two characters. Results include both movies and series.',
      }),
    ]);
  }

  private openDetail(media: Media): void {
    this.ctx.router.push('detail', { media, __section: this.ctx.router.currentSection() || 'search' });
  }
}
