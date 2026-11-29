import { platform } from '../core/platform';
import { AvPlayAdapter } from './avplay-adapter';
import { Html5Adapter } from './html5-adapter';
import type { AdapterCallbacks, PlaybackAdapter } from './types';

export function createAdapter(
  container: HTMLElement,
  callbacks: AdapterCallbacks
): PlaybackAdapter {
  if (platform().hasAvplay) {
    try {
      return new AvPlayAdapter(callbacks, container);
    } catch (error) {
      console.warn('[player] AVPlay unavailable, falling back to HTML5 video', error);
    }
  }
  return new Html5Adapter(container, callbacks);
}
