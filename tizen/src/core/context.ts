import type { CCloudApi } from '../data/ccloud-api';
import type { ConnectivityService } from '../data/connectivity';
import type { FavoritesService } from '../data/favorites';
import type { ResumeService } from '../data/resume';
import type { WatchedService } from '../data/watched';
import type { FocusManager } from './focus';
import type { ModalManager } from './modal';
import type { PlatformInfo } from './platform';
import type { Router } from './router';
import type { SettingsService } from './settings';
import type { ToastKind } from './toast';

export type { Screen } from './router';

export interface AppServices {
  api: CCloudApi;
  settings: SettingsService;
  favorites: FavoritesService;
  watched: WatchedService;
  resume: ResumeService;
  connectivity: ConnectivityService;
  focus: FocusManager;
  router: Router;
  modal: ModalManager;
  platform: PlatformInfo;
  toast: (message: string, kind?: ToastKind, duration?: number) => void;
  requestExit: () => void;
  /** Scroll container that hosts the mounted screen; used by screens for scroll/refresh. */
  shellScreenHost: HTMLElement;
}

export type RouteParams = Record<string, unknown>;

export interface ScreenContext extends AppServices {
  params: RouteParams;
}
