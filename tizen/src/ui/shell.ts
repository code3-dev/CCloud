import { h, icon } from '../core/dom';
import { getAppVersion, platform } from '../core/platform';
import type { ConnectionStatus } from '../data/connectivity';
import type { FavoritesService } from '../data/favorites';

export type SectionName = 'movies' | 'series' | 'search' | 'favorites' | 'settings';

interface NavItem {
  section: SectionName;
  label: string;
  route: string;
  iconName: string;
}

const NAV: NavItem[] = [
  { section: 'movies', label: 'Movies', route: 'movies', iconName: 'film' },
  { section: 'series', label: 'Series', route: 'series', iconName: 'series' },
  { section: 'search', label: 'Search', route: 'search', iconName: 'search' },
  { section: 'favorites', label: 'Favourites', route: 'favorites', iconName: 'heart' },
  { section: 'settings', label: 'Settings', route: 'settings', iconName: 'settings' },
];

export class Shell {
  readonly element: HTMLElement;
  readonly screenHost: HTMLElement;
  readonly modalHost: HTMLElement;
  readonly toastHost: HTMLElement;
  private navButtons = new Map<SectionName, HTMLButtonElement>();
  private onlineLabel: HTMLElement;
  private offlineBanner: HTMLElement;
  private clockLabel: HTMLElement;
  private favoritesBadge: HTMLElement;
  private clockTimer = 0;
  private unsubscribeFavorites: (() => void) | null = null;

  constructor(
    private readonly onNavigate: (section: SectionName, route: string) => void,
    favorites: FavoritesService
  ) {
    this.onlineLabel = h('span', { class: 'status-value', text: 'Online' });
    this.clockLabel = h('span', { class: 'status-clock' });
    this.offlineBanner = h('div', { class: 'offline-banner', attrs: { role: 'status', hidden: true } }, [
      icon('info'),
      h('span', { text: 'No network connection. Some content may be unavailable.' }),
    ]);
    this.favoritesBadge = h('span', { class: 'nav-badge', attrs: { hidden: true } });

    const nav = h('nav', { class: 'nav', attrs: { 'aria-label': 'Main navigation' } });
    for (const item of NAV) {
      const badge = item.section === 'favorites' ? this.favoritesBadge : null;
      const button = h(
        'button',
        {
          class: 'nav-item',
          attrs: { type: 'button', 'aria-label': item.label },
          dataset: { section: item.section },
          focusable: true,
        },
        [icon(item.iconName, 'nav-icon'), h('span', { class: 'nav-label', text: item.label }), badge]
      );
      button.addEventListener('click', () => this.onNavigate(item.section, item.route));
      this.navButtons.set(item.section, button);
      nav.appendChild(button);
    }

    const platformInfo = platform();
    const sidebar = h('aside', { class: 'sidebar' }, [
      h('div', { class: 'brand' }, [
        h('img', {
          class: 'brand-logo',
          attrs: { src: 'assets/img/logo.png', alt: '', draggable: 'false' },
        }),
        h('div', { class: 'brand-text' }, [
          h('span', { class: 'brand-name', text: 'CCloud' }),
          h('span', { class: 'brand-tag', text: 'Cinema on TV' }),
        ]),
      ]),
      nav,
      h('div', { class: 'sidebar-foot' }, [
        h('div', { class: 'status-row' }, [
          h('span', { class: 'status-dot', attrs: { 'aria-hidden': 'true' } }),
          this.onlineLabel,
        ]),
        h('div', { class: 'status-row status-muted' }, [
          h('span', { text: platformInfo.isTizen ? 'Tizen TV' : 'Preview mode' }),
        ]),
        this.clockLabel,
        h('div', { class: 'status-row status-muted status-version' }, [
          h('span', { text: `v${getAppVersion()}` }),
        ]),
      ]),
    ]);

    this.screenHost = h('div', { class: 'screen-host' });
    const main = h('main', { class: 'main', attrs: { role: 'main' } }, [
      this.offlineBanner,
      this.screenHost,
    ]);
    this.modalHost = h('div', { class: 'modal-host' });
    this.toastHost = h('div', { class: 'toast-host', attrs: { 'aria-live': 'polite' } });

    this.element = h('div', { class: 'app-root' }, [sidebar, main, this.modalHost, this.toastHost]);

    this.updateClock();
    this.clockTimer = window.setInterval(() => this.updateClock(), 30_000);
    this.setConnectivity('checking');
    this.updateFavorites(favorites.list().length);
    this.unsubscribeFavorites = favorites.onChange.on((items) => this.updateFavorites(items.length));
  }

  setActive(section: string): void {
    for (const [name, button] of this.navButtons) {
      const active = name === section;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }

  setPlayerMode(enabled: boolean): void {
    this.element.classList.toggle('is-player', enabled);
  }

  /** Kept for screens that only know a boolean link state. */
  updateOnline(online: boolean): void {
    this.setConnectivity(online ? 'online' : 'offline');
  }

  setConnectivity(status: ConnectionStatus): void {
    const offline = status === 'offline';
    const checking = status === 'checking';
    this.element.classList.toggle('is-offline', offline);
    this.element.classList.toggle('is-checking', checking);
    if (this.onlineLabel) {
      this.onlineLabel.textContent = offline ? 'Offline' : checking ? 'Checking…' : 'Online';
      this.onlineLabel.title = offline
        ? 'The content server is unreachable'
        : checking
          ? 'Checking the content server'
          : 'The content server is reachable';
    }
    if (this.offlineBanner) this.offlineBanner.hidden = !offline;
  }

  focusNav(section: SectionName): void {
    const button = this.navButtons.get(section);
    if (button) button.focus();
  }

  destroy(): void {
    window.clearInterval(this.clockTimer);
    if (this.unsubscribeFavorites) this.unsubscribeFavorites();
  }

  private updateClock(): void {
    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    this.clockLabel.textContent = `${hours}:${minutes}`;
    this.clockLabel.setAttribute('datetime', now.toISOString());
  }

  private updateFavorites(count: number): void {
    if (!this.favoritesBadge) return;
    this.favoritesBadge.hidden = count === 0;
    this.favoritesBadge.textContent = count > 99 ? '99+' : String(count);
  }
}
