/** Tizen / Samsung TV key codes that are not part of the DOM KeyboardEvent union. */
export const Key = {
  BACK: 10009,
  ENTER: 13,
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  SPACE: 32,
  BACKSPACE: 8,
  ESCAPE: 27,
  MEDIA_PLAY_PAUSE: 10252,
  MEDIA_PLAY: 415,
  MEDIA_PAUSE: 19,
  MEDIA_STOP: 413,
  MEDIA_FF: 417,
  MEDIA_REW: 412,
  MEDIA_TRACK_NEXT: 10233,
  MEDIA_TRACK_PREV: 10232,
  INFO: 457,
  EXIT: 10182,
  COLOR_RED: 403,
  COLOR_GREEN: 404,
  COLOR_YELLOW: 405,
  COLOR_BLUE: 406,
  CHANNEL_UP: 427,
  CHANNEL_DOWN: 428,
  VOLUME_UP: 447,
  VOLUME_DOWN: 448,
  MUTE: 449,
} as const;

export type Direction = 'up' | 'down' | 'left' | 'right';

export function directionFromKey(keyCode: number): Direction | null {
  switch (keyCode) {
    case Key.UP:
      return 'up';
    case Key.DOWN:
      return 'down';
    case Key.LEFT:
      return 'left';
    case Key.RIGHT:
      return 'right';
    default:
      return null;
  }
}

export function isMediaKey(keyCode: number): boolean {
  return (
    keyCode === Key.MEDIA_PLAY_PAUSE ||
    keyCode === Key.MEDIA_PLAY ||
    keyCode === Key.MEDIA_PAUSE ||
    keyCode === Key.MEDIA_STOP ||
    keyCode === Key.MEDIA_FF ||
    keyCode === Key.MEDIA_REW ||
    keyCode === Key.MEDIA_TRACK_NEXT ||
    keyCode === Key.MEDIA_TRACK_PREV
  );
}

export function isPrintableKey(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return event.key.length === 1 && event.key !== ' ' ? true : event.key === ' ';
}

/**
 * Keys the TV needs reserved through tizen.tvinputdevice.registerKey. Registering is best-effort:
 * arrow/enter/back always arrive as DOM events, media keys may not without registration.
 */
export const TIZEN_REGISTERED_KEYS = [
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaFastForward',
  'MediaRewind',
  'MediaTrackPrevious',
  'MediaTrackNext',
  'Info',
  'ColorF0Red',
  'ColorF1Green',
  'ColorF2Yellow',
  'ColorF3Blue',
];
