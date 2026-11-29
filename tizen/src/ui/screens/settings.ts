import { Screen, ScreenContext } from '../../core/context';
import { h, icon } from '../../core/dom';
import { APP_BUILD, getAppVersion } from '../../core/platform';
import {
  ACCENT_COLORS,
  AppSettings,
  PRIMARY_COLORS,
  SEEK_OPTIONS,
  ThemeMode,
} from '../../core/settings';
import type { ConnectionStatus } from '../../data/connectivity';
import { API_BASE } from '../../data/models';
import { button, chip, renderInto } from '../components';

const TEXT_COLORS = ['#ffffff', '#ffeb3b', '#7dd3fc', '#a7f3d0', '#fbcfe8', '#fdba74'];
const BACKGROUND_COLORS = ['#000000', '#101828', '#1f2937', '#3f1d1d'];

function rgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16) || 0;
  const g = parseInt(value.slice(2, 4), 16) || 0;
  const b = parseInt(value.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`;
}

export class SettingsScreen implements Screen {
  readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private readonly unsubscribeConnectivity: () => void;
  private connectionStatus: HTMLElement | null = null;
  private isDestroyed = false;

  constructor(private readonly ctx: ScreenContext) {
    this.body = h('div', { class: 'settings-body' });
    this.el = h('section', { class: 'screen settings-screen' }, [
      h('header', { class: 'screen-head' }, [
        h('div', { class: 'screen-heading' }, [
          h('p', { class: 'eyebrow', text: 'This TV' }),
          h('h1', { class: 'screen-title', text: 'Settings' }),
          h('p', {
            class: 'screen-subtitle',
            text: 'Appearance, playback and subtitle preferences are stored on this TV.',
          }),
        ]),
      ]),
      this.body,
    ]);
    this.renderBody();
    this.unsubscribeConnectivity = ctx.connectivity.onChange.on((status) =>
      this.updateConnection(status)
    );
  }

  initialFocus(): HTMLElement | null {
    return this.el.querySelector<HTMLElement>('[data-focusable]');
  }

  destroy(): void {
    this.isDestroyed = true;
    this.unsubscribeConnectivity();
  }

  private settings(): AppSettings {
    return this.ctx.settings.get();
  }

  private apply(patch: Partial<AppSettings>, focusKey: string): void {
    this.ctx.settings.update(patch);
    this.rerender(focusKey);
  }

  private rerender(focusKey: string): void {
    const scroll = this.ctx.shellScreenHost.scrollTop;
    this.renderBody();
    this.ctx.shellScreenHost.scrollTop = scroll;
    const target = this.findSetting(focusKey);
    if (target) this.ctx.focus.focus(target, false);
  }

  private findSetting(key: string): HTMLElement | null {
    const nodes = Array.from(this.body.querySelectorAll<HTMLElement>('[data-setting]'));
    return nodes.find((node) => node.dataset.setting === key) || null;
  }

  private renderBody(): void {
    const settings = this.settings();
    renderInto(this.body, [
      this.appearanceSection(settings),
      this.playbackSection(settings),
      this.connectionSection(),
      this.subtitleSection(settings),
      this.textSection(settings),
      this.dataSection(settings),
      this.aboutSection(),
    ]);
  }

  private section(
    title: string,
    description: string,
    rows: Array<HTMLElement | null>
  ): HTMLElement {
    return h('section', { class: 'settings-section' }, [
      h('div', { class: 'settings-section-head' }, [
        h('h2', { class: 'settings-section-title', text: title }),
        h('p', { class: 'settings-section-note', text: description }),
      ]),
      h('div', { class: 'settings-rows' }, rows),
    ]);
  }

  private row(name: string, help: string, control: HTMLElement | HTMLElement[]): HTMLElement {
    return h('div', { class: 'setting-row' }, [
      h('div', { class: 'setting-label' }, [
        h('span', { class: 'setting-name', text: name }),
        help ? h('span', { class: 'setting-help', text: help }) : null,
      ]),
      h('div', { class: 'setting-control' }, control),
    ]);
  }

  private appearanceSection(settings: AppSettings): HTMLElement {
    const themeChips = (['dark', 'light', 'system'] as ThemeMode[]).map((mode) =>
      chip(this.themeLabel(mode), {
        active: settings.themeMode === mode,
        dataset: { setting: `theme-${mode}` },
        onSelect: () => this.apply({ themeMode: mode }, `theme-${mode}`),
      })
    );
    const primary = PRIMARY_COLORS.map((color) =>
      this.swatch(color, settings.primaryColor === color, `Primary colour ${color}`, `primary-${color}`, () =>
        this.apply({ primaryColor: color }, `primary-${color}`)
      )
    );
    const accent = ACCENT_COLORS.map((color) =>
      this.swatch(color, settings.accentColor === color, `Accent colour ${color}`, `accent-${color}`, () =>
        this.apply({ accentColor: color }, `accent-${color}`)
      )
    );
    return this.section(
      'Appearance',
      'Themes and colours apply immediately across the app.',
      [
        this.row('Theme', 'Dark is recommended for a bright room and a TV panel.', themeChips),
        this.row('Primary colour', 'Buttons, active chips and highlights.', primary),
        this.row('Accent colour', 'Focus rings and small highlights.', accent),
      ]
    );
  }

  private playbackSection(settings: AppSettings): HTMLElement {
    const seek = SEEK_OPTIONS.map((seconds) =>
      chip(`${seconds}s`, {
        active: settings.seekSeconds === seconds,
        dataset: { setting: `seek-${seconds}` },
        onSelect: () => this.apply({ seekSeconds: seconds }, `seek-${seconds}`),
      })
    );
    return this.section('Playback', 'Used by the player and remote-control seek keys.', [
      this.row(
        'Seek step',
        'The fixed jump used by the rewind/forward buttons, the media keys, and ←/→ while the controls are hidden. The on-screen timeline is separate: while it has focus, ←/→ preview a position with its own step (1/300 of the runtime, 5–30 s) and OK jumps there.',
        seek
      ),
      this.row(
        'Autoplay next episode',
        'When an episode ends, the next one starts after a short countdown.',
        this.toggle('autoplay', settings.autoplayNext, (value) =>
          this.apply({ autoplayNext: value }, 'toggle-autoplay')
        )
      ),
    ]);
  }

  private connectionSection(): HTMLElement {
    this.connectionStatus = h('span', {
      class: `connection-state is-${this.ctx.connectivity.status()}`,
      text: this.connectionLabel(this.ctx.connectivity.status()),
    });
    const check = button('Check now', {
      variant: 'secondary',
      iconName: 'refresh',
      onSelect: () => {
        void this.checkConnection();
      },
    });
    check.dataset.setting = 'check-connection';
    return this.section(
      'Connection',
      'Reachability is measured with a real request to the content server, not just the Wi-Fi link.',
      [
        this.row(
          'Status',
          'Probes run every 15 seconds while online and every 5 seconds while offline.',
          h('div', { class: 'connection-control' }, [this.connectionStatus, check])
        ),
      ]
    );
  }

  private connectionLabel(status: ConnectionStatus): string {
    if (status === 'offline') return 'Offline';
    if (status === 'checking') return 'Checking…';
    return 'Online';
  }

  private updateConnection(status: ConnectionStatus): void {
    if (!this.connectionStatus) return;
    this.connectionStatus.textContent = this.connectionLabel(status);
    this.connectionStatus.className = `connection-state is-${status}`;
  }

  private async checkConnection(): Promise<void> {
    const status = await this.ctx.connectivity.checkNow();
    if (this.isDestroyed) return;
    this.updateConnection(status);
    this.ctx.toast(
      status === 'online' ? 'Content server is reachable' : 'No connection to the content server',
      status === 'online' ? 'success' : 'error',
      status === 'online' ? 2200 : 2800
    );
  }

  private subtitleSection(settings: AppSettings): HTMLElement {
    const textColors = TEXT_COLORS.map((color) =>
      this.swatch(color, settings.subtitleTextColor === color, `Subtitle text ${color}`, `subtext-${color}`, () =>
        this.apply({ subtitleTextColor: color }, `subtext-${color}`)
      )
    );
    const backgroundColors = BACKGROUND_COLORS.map((color) =>
      this.swatch(
        color,
        settings.subtitleBackground === color,
        `Subtitle background ${color}`,
        `subbg-${color}`,
        () => this.apply({ subtitleBackground: color }, `subbg-${color}`)
      )
    );
    const preview = this.preview(settings);
    return this.section(
      'Subtitles',
      'Track selection is handled by the player menu. Subtitle cues come from the stream and are drawn by the app.',
      [
        this.row(
          'Subtitles',
          'Default state when a new stream opens.',
          this.toggle('subtitles', settings.subtitleEnabled, (value) =>
            this.apply({ subtitleEnabled: value }, 'toggle-subtitles')
          )
        ),
        this.row(
          'Text size',
          '16–48 px for the app subtitle overlay and this preview.',
          this.stepper('subsize', settings.subtitleFontSize, 16, 48, 2, (value) => `${value} px`, (value, key) =>
            this.apply({ subtitleFontSize: value }, key)
          )
        ),
        this.row('Text colour', 'Applied to cue text when the TV provides it.', textColors),
        this.row('Background', 'Solid colour behind cue text.', backgroundColors),
        this.row(
          'Background opacity',
          '0% is fully transparent.',
          this.stepper('subopacity', Math.round(settings.subtitleBackgroundOpacity * 100), 0, 100, 10, (value) => `${value}%`, (value, key) =>
            this.apply({ subtitleBackgroundOpacity: value / 100 }, key)
          )
        ),
        this.row(
          'Text outline',
          'Border thickness around cue text.',
          this.stepper('subborder', settings.subtitleBorderWidth, 0, 4, 1, (value) => `${value} px`, (value, key) =>
            this.apply({ subtitleBorderWidth: value }, key)
          )
        ),
        this.row('Preview', 'Exactly how the app overlay renders cues.', preview),
        h('p', {
          class: 'settings-disclaimer',
          text:
            'AVPlay has no API to style subtitles embedded in the video file. Those are rendered by the TV using the TV\'s own subtitle settings. The options above are saved and applied to the app overlay when the platform emits cue text, and to the preview above.',
        }),
      ]
    );
  }

  private textSection(settings: AppSettings): HTMLElement {
    const fonts = [
      { value: 'vazirmatn' as const, label: 'Vazirmatn (bundled)' },
      { value: 'system' as const, label: 'Default TV font' },
    ].map((entry) =>
      chip(entry.label, {
        active: settings.fontFamily === entry.value,
        dataset: { setting: `font-${entry.value}` },
        onSelect: () => this.apply({ fontFamily: entry.value }, `font-${entry.value}`),
      })
    );
    return this.section('Text and motion', 'Comfort options for the whole interface.', [
      this.row('Interface font', 'Vazirmatn is bundled with the app and covers Persian.', fonts),
      this.row(
        'Reduce motion',
        'Turns off non-essential transitions and animation.',
        this.toggle('motion', settings.reduceMotion, (value) =>
          this.apply({ reduceMotion: value }, 'toggle-motion')
        )
      ),
    ]);
  }

  private dataSection(settings: AppSettings): HTMLElement {
    const watchedCount = this.ctx.watched.count();
    const favouriteCount = this.ctx.favorites.list().length;
    const clearWatched = button('Clear watched history', {
      variant: 'secondary',
      iconName: 'trash',
      onSelect: () => this.confirmClearWatched(),
    });
    clearWatched.dataset.setting = 'clear-watched';
    const reset = button('Reset all settings', {
      variant: 'danger',
      iconName: 'refresh',
      onSelect: () => this.confirmReset(),
    });
    reset.dataset.setting = 'reset-settings';
    return this.section('Data on this TV', 'Nothing is uploaded; everything is stored locally.', [
      this.row(
        'Watched episodes',
        `${watchedCount} episode${watchedCount === 1 ? '' : 's'} marked watched.`,
        clearWatched
      ),
      this.row(
        'Settings',
        'Restores theme, playback, subtitle and text defaults.',
        reset
      ),
      this.row(
        'Favourites',
        `${favouriteCount} saved title${
          favouriteCount === 1 ? '' : 's'
        } — manage them on the Favourites screen.`,
        h('span', { class: 'setting-static', text: 'Stored locally' })
      ),
    ]);
  }

  private aboutSection(): HTMLElement {
    const platformInfo = this.ctx.platform;
    const rows: HTMLElement[] = [];
    const addRow = (label: string, value: string): void => {
      rows.push(
        h('div', { class: 'about-row' }, [
          h('span', { class: 'about-label', text: label }),
          h('span', { class: 'about-value', text: value }),
        ])
      );
    };
    addRow('App version', getAppVersion());
    addRow('Build', APP_BUILD);
    addRow('Created by', 'Hossain Pira and Esmaeil Hatami');
    addRow('Platform', platformInfo.isTizen ? 'Samsung Tizen TV' : 'Desktop preview (HTML5 video)');
    addRow('Device', platformInfo.model);
    addRow('Tizen version', platformInfo.version);
    addRow('Firmware', platformInfo.firmware);
    addRow('Storage', platformInfo.persistentStorage ? 'Persistent localStorage' : 'Memory only');
    addRow('Player', platformInfo.hasAvplay ? 'Samsung AVPlay' : 'HTML5 video fallback');
    addRow('API', API_BASE);
    return this.section('About CCloud', 'Credits, version, platform and known limitations.', [
      h('div', { class: 'about-grid' }, rows),
      h('p', {
        class: 'about-credit',
        text: 'CCloud TV is designed and developed by Hossain Pira and Esmaeil Hatami.',
      }),
      h('ul', { class: 'about-limitations' }, [
        h('li', {
          text:
            'Embedded subtitle appearance is controlled by the TV. The app cannot restyle AVPlay subtitle rendering.',
        }),
        h('li', {
          text:
            'Playback speed is limited to the rates AVPlay supports for progressive HTTP: 1×, 2×, 4× and 8×.',
        }),
        h('li', {
          text:
            'Some 10-bit HEVC files may be rejected by the TV decoder; the player then offers another quality.',
        }),
        h('li', {
          text:
            'Downloads and external-player hand-off are Android features and are intentionally not present on TV.',
        }),
      ]),
    ]);
  }

  private themeLabel(mode: ThemeMode): string {
    if (mode === 'light') return 'Light';
    if (mode === 'system') return 'System';
    return 'Dark';
  }

  private toggle(name: string, value: boolean, onChange: (value: boolean) => void): HTMLElement {
    const node = h(
      'button',
      {
        class: `setting-toggle${value ? ' is-on' : ''}`,
        attrs: {
          type: 'button',
          role: 'switch',
          'aria-checked': value ? 'true' : 'false',
          'aria-label': `${name}: ${value ? 'on' : 'off'}`,
        },
        dataset: { setting: `toggle-${name}` },
        focusable: true,
      },
      [
        h('span', { class: 'toggle-track' }, h('span', { class: 'toggle-thumb' })),
        h('span', { class: 'toggle-label', text: value ? 'On' : 'Off' }),
      ]
    );
    node.addEventListener('click', () => onChange(!value));
    return node;
  }

  private swatch(
    color: string,
    active: boolean,
    label: string,
    key: string,
    onSelect: () => void
  ): HTMLButtonElement {
    const node = h('button', {
      class: `swatch${active ? ' is-active' : ''}`,
      attrs: {
        type: 'button',
        'aria-label': label,
        'aria-pressed': active ? 'true' : 'false',
        title: label,
      },
      dataset: { setting: key, color },
      focusable: true,
    });
    node.style.backgroundColor = color;
    if (active) node.appendChild(icon('check', 'icon icon-xs swatch-check'));
    node.addEventListener('click', onSelect);
    return node;
  }

  private stepper(
    key: string,
    value: number,
    min: number,
    max: number,
    step: number,
    format: (value: number) => string,
    onChange: (value: number, focusKey: string) => void
  ): HTMLElement {
    const decrease = h(
      'button',
      {
        class: 'btn btn-icon stepper-btn',
        attrs: { type: 'button', 'aria-label': 'Decrease' },
        dataset: { setting: `step-${key}-dec` },
        focusable: true,
      },
      h('span', { text: '−' })
    );
    const increase = h(
      'button',
      {
        class: 'btn btn-icon stepper-btn',
        attrs: { type: 'button', 'aria-label': 'Increase' },
        dataset: { setting: `step-${key}-inc` },
        focusable: true,
      },
      h('span', { text: '+' })
    );
    decrease.addEventListener('click', () => {
      if (value <= min) return;
      onChange(Math.max(min, value - step), `step-${key}-dec`);
    });
    increase.addEventListener('click', () => {
      if (value >= max) return;
      onChange(Math.min(max, value + step), `step-${key}-inc`);
    });
    return h('div', { class: 'setting-stepper' }, [
      decrease,
      h('span', { class: 'setting-value', text: format(value) }),
      increase,
    ]);
  }

  private preview(settings: AppSettings): HTMLElement {
    const cue = h('span', { class: 'subtitle-cue', text: 'نمونه زیرنویس · Sample subtitle' });
    cue.style.fontSize = `${settings.subtitleFontSize}px`;
    cue.style.color = settings.subtitleTextColor;
    cue.style.backgroundColor = rgba(settings.subtitleBackground, settings.subtitleBackgroundOpacity);
    const width = settings.subtitleBorderWidth;
    cue.style.textShadow = width
      ? [
          `-${width}px 0 ${settings.subtitleBorderColor}`,
          `${width}px 0 ${settings.subtitleBorderColor}`,
          `0 -${width}px ${settings.subtitleBorderColor}`,
          `0 ${width}px ${settings.subtitleBorderColor}`,
        ].join(', ')
      : 'none';
    return h('div', { class: 'subtitle-preview' }, cue);
  }

  private confirmClearWatched(): void {
    const count = this.ctx.watched.count();
    if (!count) {
      this.ctx.toast('No watched episodes to clear.', 'info', 2000);
      return;
    }
    this.ctx.modal
      .confirm({
        title: 'Clear watched history?',
        message: `This removes ${count} watched episode mark${count === 1 ? '' : 's'}. It does not delete favourites.`,
        confirmLabel: 'Clear history',
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) return;
        this.ctx.watched.clear();
        this.ctx.toast('Watched history cleared', 'success', 2200);
        this.rerender('clear-watched');
      });
  }

  private confirmReset(): void {
    this.ctx.modal
      .confirm({
        title: 'Reset all settings?',
        message:
          'Theme, colours, playback, subtitle appearance and text options return to their defaults. Favourites and watched history are kept.',
        confirmLabel: 'Reset settings',
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) return;
        this.ctx.settings.reset();
        this.ctx.toast('Settings reset to defaults', 'success', 2200);
        this.rerender('reset-settings');
      });
  }
}
