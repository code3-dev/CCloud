import { AppServices } from './core/context';
import { h } from './core/dom';
import { FocusManager } from './core/focus';
import { directionFromKey, Key } from './core/keys';
import { ModalManager } from './core/modal';
import { exitApplication, platform, registerRemoteKeys } from './core/platform';
import { Router, Screen } from './core/router';
import { SettingsService } from './core/settings';
import { storageGet, storageSet, isPersistent } from './core/storage';
import { setToastHost, toast } from './core/toast';
import { HttpClient } from './data/api-client';
import { CCloudApi } from './data/ccloud-api';
import { ConnectivityService } from './data/connectivity';
import { FavoritesService } from './data/favorites';
import { ResumeService } from './data/resume';
import { WatchedService } from './data/watched';
import { CatalogScreen } from './ui/screens/catalog';
import { DetailScreen } from './ui/screens/detail';
import { FavoritesScreen } from './ui/screens/favorites';
import { PlayerScreen } from './ui/screens/player-screen';
import { SearchScreen } from './ui/screens/search';
import { SettingsScreen } from './ui/screens/settings';
import { Shell, SectionName } from './ui/shell';

function boot(): void {
  const root = document.getElementById('app');
  if (!root) {
    console.error('[app] #app host is missing');
    return;
  }

  const platformInfo = platform();
  const settings = new SettingsService();
  const connectivity = new ConnectivityService();
  const http = new HttpClient({
    onReachable: () => connectivity.noteResponse(),
    onUnreachable: () => connectivity.noteNetworkError(),
  });
  const api = new CCloudApi(http);
  const favorites = new FavoritesService();
  const watched = new WatchedService();
  const resume = new ResumeService();

  const shell = new Shell((section, route) => navigate(section, route), favorites);
  root.appendChild(shell.element);
  setToastHost(shell.toastHost);

  let lastStableConnection: 'online' | 'offline' | null = null;
  connectivity.onChange.on((status) => {
    shell.setConnectivity(status);
    if (status === 'checking') return;
    if (lastStableConnection && lastStableConnection !== status) {
      if (status === 'offline') {
        toast('Network connection lost. Some content may be unavailable.', 'error', 3600);
      } else {
        toast('Network connection restored', 'success', 2200);
      }
    }
    lastStableConnection = status;
  });
  connectivity.start();

  const focus = new FocusManager(shell.element);
  const modal = new ModalManager(shell.modalHost, focus);
  const router = new Router(shell.screenHost, focus, shell.element);

  let exitDialogOpen = false;

  const requestExit = (): void => {
    if (exitDialogOpen) return;
    exitDialogOpen = true;
    modal
      .confirm({
        title: 'Exit CCloud?',
        message: 'Playback will stop and the app will close. Settings and favourites are kept.',
        confirmLabel: 'Exit',
        cancelLabel: 'Stay',
        danger: true,
      })
      .then((confirmed) => {
        exitDialogOpen = false;
        if (confirmed) exitApplication();
      });
  };

  const services: AppServices = {
    api,
    settings,
    favorites,
    watched,
    resume,
    connectivity,
    focus,
    router,
    modal,
    platform: platformInfo,
    toast,
    requestExit,
    shellScreenHost: shell.screenHost,
  };
  router.bind(services);

  router.register('movies', (context) => new CatalogScreen(context), 'movies');
  router.register('series', (context) => new CatalogScreen(context), 'series');
  router.register('search', (context) => new SearchScreen(context), 'search');
  router.register('favorites', (context) => new FavoritesScreen(context), 'favorites');
  router.register('settings', (context) => new SettingsScreen(context), 'settings');
  router.register('detail', (context) => new DetailScreen(context), 'movies');
  router.register('player', (context) => new PlayerScreen(context), 'movies');

  router.onChange.on((change) => {
    shell.setActive(change.section);
    shell.setPlayerMode(change.name === 'player');
  });

  function navigate(section: SectionName, route: string): void {
    if (section === 'movies') router.reset(route, { kind: 'movie' });
    else if (section === 'series') router.reset(route, { kind: 'series' });
    else router.reset(route);
  }

  function currentScreen(): Screen | null {
    return router.current();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const code = event.keyCode;

    if (modal.isOpen()) {
      if (code === Key.BACK) {
        event.preventDefault();
        modal.back();
        return;
      }
      if (code === Key.ENTER) {
        event.preventDefault();
        focus.activate();
        return;
      }
      const direction = directionFromKey(code);
      if (direction) {
        event.preventDefault();
        focus.move(direction);
        return;
      }
      return;
    }

    const screen = currentScreen();
    if (screen && screen.onKey && screen.onKey(event)) {
      event.preventDefault();
      return;
    }

    if (code === Key.BACK) {
      event.preventDefault();
      if (screen && screen.onBack && screen.onBack()) return;
      if (router.back()) return;
      requestExit();
      return;
    }

    const direction = directionFromKey(code);
    if (direction) {
      event.preventDefault();
      focus.move(direction);
      return;
    }

    if (code === Key.ENTER || code === Key.SPACE) {
      event.preventDefault();
      focus.activate();
      return;
    }

    if (code === Key.BACKSPACE) {
      event.preventDefault();
      return;
    }
  }

  document.addEventListener('keydown', onKeyDown);

  window.addEventListener('error', (event) => {
    console.error('[app] unhandled error', event.error || event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    console.error('[app] unhandled promise rejection', event.reason);
  });

  registerRemoteKeys();

  router.start('movies', { kind: 'movie' });

  if (!isPersistent()) {
    toast('Persistent storage is unavailable; favourites and settings will not survive a restart.', 'error', 5200);
  }

  if (!storageGet('ccloud.welcome.v1')) {
    storageSet('ccloud.welcome.v1', '1');
    window.setTimeout(() => {
      modal.open({
        title: 'Welcome to CCloud',
        subtitle: platformInfo.isTizen ? 'Cinema on your Samsung TV' : 'Desktop preview mode',
        width: 'medium',
        body: h('div', { class: 'welcome-body' }, [
          h('p', {
            text:
              'Use the remote to browse movies and series, search the catalogue, and save favourites. Everything is stored on this TV.',
          }),
          h('ul', { class: 'welcome-list' }, [
            h('li', { text: 'Arrows move focus, OK selects, Back returns.' }),
            h('li', { text: 'The player supports quality, audio, subtitle and speed menus.' }),
            h('li', {
              text:
                'Subtitles inside a stream are timed by the TV and drawn by the app, so text size, colour and outline from Settings apply.',
            }),
          ]),
          h('p', {
            class: 'muted',
            text: platformInfo.isTizen
              ? `Device: ${platformInfo.model} · Tizen ${platformInfo.version}`
              : 'AVPlay is not present, so the HTML5 player is used for desktop verification.',
          }),
        ]),
        actions: [
          {
            label: 'Start watching',
            primary: true,
            onSelect: () => undefined,
          },
        ],
        focusAction: 0,
      });
    }, 700);
  }

  const bootLayer = document.getElementById('boot');
  if (bootLayer) {
    const status = bootLayer.querySelector<HTMLElement>('[data-boot-status]');
    if (status) {
      status.textContent = platformInfo.isTizen
        ? `${platformInfo.model} · Tizen ${platformInfo.version}`
        : 'Preview mode · HTML5 player';
    }
    bootLayer.classList.add('boot-done');
    window.setTimeout(() => {
      if (bootLayer.parentNode) bootLayer.parentNode.removeChild(bootLayer);
    }, 520);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
