import { Emitter } from './events';
import { readJson, writeJson } from './storage';

export type ThemeMode = 'dark' | 'light' | 'system';
export type FontChoice = 'system' | 'vazirmatn';

export interface AppSettings {
  themeMode: ThemeMode;
  primaryColor: string;
  accentColor: string;
  subtitleEnabled: boolean;
  subtitleTextColor: string;
  subtitleBackground: string;
  subtitleBackgroundOpacity: number;
  subtitleBorderColor: string;
  subtitleBorderWidth: number;
  subtitleFontSize: number;
  seekSeconds: number;
  autoplayNext: boolean;
  fontFamily: FontChoice;
  reduceMotion: boolean;
}

const SETTINGS_KEY = 'ccloud.settings.v1';

export const PRIMARY_COLORS = [
  '#6650a4',
  '#006a6a',
  '#ba1a1a',
  '#7d5260',
  '#625b71',
  '#006d32',
  '#3b5ba9',
  '#ffb700',
] as const;

export const ACCENT_COLORS = [
  '#ffb23e',
  '#48d6d6',
  '#ff6b6b',
  '#b388ff',
  '#a3e635',
  '#60a5fa',
  '#f472b6',
  '#facc15',
] as const;

export const SEEK_OPTIONS = [10, 15, 30] as const;

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: 'dark',
  primaryColor: '#6650a4',
  accentColor: '#ffb23e',
  subtitleEnabled: true,
  subtitleTextColor: '#ffeb3b',
  subtitleBackground: '#000000',
  subtitleBackgroundOpacity: 0.55,
  subtitleBorderColor: '#000000',
  subtitleBorderWidth: 2,
  subtitleFontSize: 30,
  seekSeconds: 10,
  autoplayNext: true,
  fontFamily: 'vazirmatn',
  reduceMotion: false,
};

const HEX = /^#[0-9a-fA-F]{6}$/;

function asNumber(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
}

function asColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Defensive merge; a corrupt or partially written settings object can never crash the UI. */
export function coerceSettings(raw: unknown): AppSettings {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const themeMode =
    source.themeMode === 'light' || source.themeMode === 'system' || source.themeMode === 'dark'
      ? source.themeMode
      : DEFAULT_SETTINGS.themeMode;
  const fontFamily = source.fontFamily === 'system' ? 'system' : 'vazirmatn';
  const seekSeconds = asNumber(source.seekSeconds, DEFAULT_SETTINGS.seekSeconds, 10, 30);
  return {
    themeMode,
    primaryColor: asColor(source.primaryColor, DEFAULT_SETTINGS.primaryColor),
    accentColor: asColor(source.accentColor, DEFAULT_SETTINGS.accentColor),
    subtitleEnabled: asBoolean(source.subtitleEnabled, DEFAULT_SETTINGS.subtitleEnabled),
    subtitleTextColor: asColor(source.subtitleTextColor, DEFAULT_SETTINGS.subtitleTextColor),
    subtitleBackground: asColor(source.subtitleBackground, DEFAULT_SETTINGS.subtitleBackground),
    subtitleBackgroundOpacity: asNumber(
      source.subtitleBackgroundOpacity,
      DEFAULT_SETTINGS.subtitleBackgroundOpacity,
      0,
      1
    ),
    subtitleBorderColor: asColor(source.subtitleBorderColor, DEFAULT_SETTINGS.subtitleBorderColor),
    subtitleBorderWidth: asNumber(
      source.subtitleBorderWidth,
      DEFAULT_SETTINGS.subtitleBorderWidth,
      0,
      4
    ),
    subtitleFontSize: asNumber(source.subtitleFontSize, DEFAULT_SETTINGS.subtitleFontSize, 16, 48),
    seekSeconds: SEEK_OPTIONS.indexOf(seekSeconds as (typeof SEEK_OPTIONS)[number]) >= 0 ? seekSeconds : 10,
    autoplayNext: asBoolean(source.autoplayNext, DEFAULT_SETTINGS.autoplayNext),
    fontFamily,
    reduceMotion: asBoolean(source.reduceMotion, DEFAULT_SETTINGS.reduceMotion),
  };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = hex.replace('#', '');
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function lighten(hex: string, amount: number): string {
  const { r, g, b } = hexToRgb(hex);
  const mix = (channel: number): number => Math.round(channel + (255 - channel) * amount);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

export function systemTheme(): 'dark' | 'light' {
  try {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark';
  } catch (error) {
    return 'dark';
  }
}

export class SettingsService {
  readonly onChange = new Emitter<AppSettings>();
  private state: AppSettings;
  private mediaQuery: MediaQueryList | null = null;

  constructor() {
    this.state = coerceSettings(readJson<unknown>(SETTINGS_KEY, {}));
    this.listenSystemTheme();
    this.apply();
  }

  get(): AppSettings {
    return this.state;
  }

  update(patch: Partial<AppSettings>): void {
    this.state = coerceSettings({ ...this.state, ...patch });
    writeJson(SETTINGS_KEY, this.state);
    this.apply();
    this.onChange.emit(this.state);
  }

  reset(): void {
    this.state = { ...DEFAULT_SETTINGS };
    writeJson(SETTINGS_KEY, this.state);
    this.apply();
    this.onChange.emit(this.state);
  }

  destroy(): void {
    if (this.mediaQuery && this.mediaQuery.removeEventListener) {
      this.mediaQuery.removeEventListener('change', this.apply);
    }
    this.onChange.clear();
  }

  private listenSystemTheme(): void {
    try {
      this.mediaQuery = window.matchMedia('(prefers-color-scheme: light)');
      if (this.mediaQuery.addEventListener) {
        this.mediaQuery.addEventListener('change', this.apply);
      } else if (this.mediaQuery.addListener) {
        this.mediaQuery.addListener(this.apply);
      }
    } catch (error) {
      this.mediaQuery = null;
    }
  }

  private apply = (): void => {
    const settings = this.state;
    const effective =
      settings.themeMode === 'system' ? systemTheme() : (settings.themeMode as 'dark' | 'light');
    const root = document.documentElement;
    root.setAttribute('data-theme', effective);
    root.style.setProperty('--primary', settings.primaryColor);
    root.style.setProperty('--primary-bright', lighten(settings.primaryColor, 0.35));
    root.style.setProperty('--primary-soft', rgba(settings.primaryColor, 0.35));
    root.style.setProperty('--primary-faint', rgba(settings.primaryColor, 0.14));
    root.style.setProperty('--accent', settings.accentColor);
    root.style.setProperty('--accent-soft', rgba(settings.accentColor, 0.25));
    root.classList.toggle('font-vazirmatn', settings.fontFamily === 'vazirmatn');
    root.classList.toggle('reduce-motion', settings.reduceMotion);
  };
}
