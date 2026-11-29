import { Screen, ScreenContext } from '../../core/context';
import { h, icon, replaceChildren } from '../../core/dom';
import { Key } from '../../core/keys';
import type { AppSettings } from '../../core/settings';
import { isTrailerSource, sortSources, sourceLabel } from '../../data/models';
import { clampPosition, formatTime, SPEEDS, speedLabel } from '../../player/format';
import { moveScrubTarget } from '../../player/timeline';
import { PlayerController, type SubtitleSidecarStatus } from '../../player/player-controller';
import type { PlaybackRequest, PlayerSnapshot } from '../../player/types';

function rgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16) || 0;
  const g = parseInt(value.slice(2, 4), 16) || 0;
  const b = parseInt(value.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`;
}

/** Compact byte count for the subtitle scan indicator and menu (`812 KB`, `4.2 MB`). */
function formatScanBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type OverlayMode = 'none' | 'error' | 'ended';

export class PlayerScreen implements Screen {
  readonly el: HTMLElement;
  private request: PlaybackRequest;
  private readonly nextRequest: PlaybackRequest | null;
  private readonly section: string;
  private readonly controller: PlayerController;
  private readonly stage: HTMLElement;
  private readonly chrome: HTMLElement;
  private readonly subtitleLayer: HTMLElement;
  private readonly subtitleCue: HTMLElement;
  private readonly bufferingLayer: HTMLElement;
  private readonly sidecarLayer: HTMLElement;
  private readonly sidecarLabel: HTMLElement;
  private readonly sidecarFill: HTMLElement;
  private sidecarNotice = '';
  private readonly bufferingLabel: HTMLElement;
  private readonly errorLayer: HTMLElement;
  private readonly errorMessage: HTMLElement;
  private readonly retryNote: HTMLElement;
  private readonly endedLayer: HTMLElement;
  private readonly endedTitle: HTMLElement;
  private readonly endedMessage: HTMLElement;
  private readonly nextCount: HTMLElement;
  private readonly toggleButton: HTMLButtonElement;
  private readonly centerToggle: HTMLButtonElement;
  private readonly rewindButton: HTMLButtonElement;
  private readonly forwardButton: HTMLButtonElement;
  private readonly qualityBadge: HTMLElement;
  private readonly speedBadge: HTMLElement;
  private readonly progressFill: HTMLElement;
  private readonly scrubFill: HTMLElement;
  private readonly scrubHandle: HTMLElement;
  private readonly timeline: HTMLElement;
  private readonly timeCurrent: HTMLElement;
  private readonly timeDuration: HTMLElement;
  private readonly seekSeconds: number;
  private readonly unsubscribeState: () => void;
  private readonly unsubscribeSubtitle: () => void;
  private readonly unsubscribeSidecar: () => void;
  private lastAdapterKind: 'avplay' | 'html5' | null = null;

  private snapshot: PlayerSnapshot | null = null;
  private controlsVisible = true;
  private overlay: OverlayMode = 'none';
  private hideTimer = 0;
  private nextTimer = 0;
  private nextSeconds = 0;
  private endedShown = false;
  private destroyed = false;
  private lastState = '';
  /** Timeline scrubbing is a separate mode from the fixed seek step. */
  private scrubActive = false;
  private scrubTarget = 0;

  constructor(private readonly ctx: ScreenContext) {
    this.request = ctx.params.request as PlaybackRequest;
    this.nextRequest = this.request.next ? this.request.next() : null;
    this.section = ctx.router.currentSection() || 'movies';
    this.seekSeconds = ctx.settings.get().seekSeconds;

    this.stage = h('div', {
      class: 'player-stage',
      attrs: { 'aria-label': 'Playback area', role: 'region' },
      focusable: true,
    });

    this.subtitleCue = h('span', { class: 'subtitle-cue' });
    this.subtitleLayer = h('div', {
      class: 'subtitle-layer',
      attrs: { 'aria-live': 'polite' },
    }, [this.subtitleCue]);
    this.subtitleLayer.hidden = true;

    this.bufferingLabel = h('span', { class: 'spinner-label', text: 'Opening stream…' });
    this.bufferingLayer = h('div', { class: 'player-buffering', attrs: { role: 'status' } }, [
      h('span', { class: 'spinner' }),
      this.bufferingLabel,
    ]);
    this.bufferingLayer.hidden = true;

    this.sidecarLabel = h('span', { class: 'sidecar-label', text: 'Preparing…' });
    this.sidecarFill = h('span', { class: 'sidecar-bar-fill' });
    this.sidecarLayer = h('div', { class: 'player-sidecar', attrs: { role: 'status' } }, [
      h('span', { class: 'sidecar-title', text: 'Subtitles' }),
      this.sidecarLabel,
      h('span', { class: 'sidecar-bar' }, [this.sidecarFill]),
    ]);
    this.sidecarLayer.hidden = true;

    const backButton = h(
      'button',
      {
        class: 'btn btn-icon player-back',
        attrs: { type: 'button', 'aria-label': 'Back' },
        focusable: true,
      },
      icon('back')
    );
    backButton.addEventListener('click', () => this.ctx.router.back());

    this.qualityBadge = h('span', { class: 'player-badge', text: sourceLabel(this.request.source) });
    this.speedBadge = h('span', { class: 'player-badge player-badge-muted', text: '1×' });

    this.centerToggle = h(
      'button',
      {
        class: 'player-center-toggle',
        attrs: { type: 'button', 'aria-label': 'Play or pause' },
        focusable: true,
      },
      icon('play', 'icon icon-xl')
    );
    this.centerToggle.addEventListener('click', () => this.controller.togglePlay());

    this.rewindButton = this.control('Rewind', 'rewind', `${this.seekSeconds}s`, () =>
      this.seek(-this.seekSeconds)
    );
    this.forwardButton = this.control('Forward', 'fastforward', `${this.seekSeconds}s`, () =>
      this.seek(this.seekSeconds)
    );
    this.toggleButton = this.control('Play', 'play', 'Play', () => this.controller.togglePlay());
    const qualityButton = this.control('Quality', 'film', 'Quality', () => this.openQuality());
    const audioButton = this.control('Audio', 'audio', 'Audio', () => this.openAudio());
    const subtitleButton = this.control('Subtitles', 'subtitles', 'Subtitles', () =>
      this.openSubtitles()
    );
    const speedButton = this.control('Speed', 'speed', 'Speed', () => this.openSpeed());
    const infoButton = this.control('Info', 'info', 'Info', () => this.openInfo());

    this.progressFill = h('div', { class: 'player-progress-fill' });
    this.scrubFill = h('div', { class: 'player-progress-scrub' });
    this.scrubHandle = h('div', { class: 'player-progress-handle' });
    this.timeline = h(
      'div',
      {
        class: 'player-timeline',
        role: 'slider',
        focusable: true,
        aria: {
          label: 'Playback timeline',
          valuemin: '0',
          valuemax: '0',
          valuenow: '0',
          valuetext: '0:00',
        },
      },
      [
        h('div', { class: 'player-progress-track' }, [
          this.progressFill,
          this.scrubFill,
          this.scrubHandle,
        ]),
      ]
    );
    this.timeline.addEventListener('focus', () => this.beginScrub());
    this.timeline.addEventListener('blur', () => this.endScrub());
    this.timeline.addEventListener('click', (event) => this.handleTimelineClick(event));
    this.timeCurrent = h('span', { class: 'player-time', text: '0:00' });
    this.timeDuration = h('span', { class: 'player-time', text: '--:--' });

    this.chrome = h('div', { class: 'player-chrome' }, [
      h('header', { class: 'player-top' }, [
        backButton,
        h('div', { class: 'player-heading' }, [
          h('h1', { class: 'player-title', text: this.request.title }),
          this.request.subtitle
            ? h('p', { class: 'player-subtitle', text: this.request.subtitle })
            : null,
        ]),
        h('div', { class: 'player-badges' }, [this.qualityBadge, this.speedBadge]),
      ]),
      h('div', { class: 'player-middle' }, [this.centerToggle]),
      h('div', { class: 'player-bottom' }, [
        h('div', { class: 'player-progress' }, [
          this.timeCurrent,
          this.timeline,
          this.timeDuration,
        ]),
        h('div', { class: 'player-controls' }, [
          this.rewindButton,
          this.toggleButton,
          this.forwardButton,
          h('span', { class: 'player-controls-gap' }),
          qualityButton,
          audioButton,
          subtitleButton,
          speedButton,
          infoButton,
        ]),
        h('p', {
          class: 'player-hint',
          text: `OK play/pause · ←/→ ${this.seekSeconds}s seek · ↑ shows controls, ↑ again selects the timeline (←/→ scrub, OK jump) · Red quality · Green audio · Yellow subtitles · Blue speed · Back exit`,
        }),
      ]),
    ]);

    this.errorMessage = h('p', { class: 'player-overlay-message' });
    this.retryNote = h('p', { class: 'player-overlay-note' });
    const retryButton = this.overlayButton('Retry', 'refresh', 'btn-primary', () =>
      this.controller.retry()
    );
    const errorQuality = this.overlayButton('Choose quality', 'film', 'btn-secondary', () =>
      this.openQuality()
    );
    const errorBack = this.overlayButton('Back', 'back', 'btn-secondary', () =>
      this.ctx.router.back()
    );
    this.errorLayer = h('div', { class: 'player-overlay', attrs: { role: 'alert', hidden: true } }, [
      h('div', { class: 'player-overlay-card' }, [
        h('div', { class: 'player-overlay-icon' }, icon('info', 'icon icon-lg')),
        h('h2', { class: 'player-overlay-title', text: 'Playback failed' }),
        this.errorMessage,
        this.retryNote,
        h('div', { class: 'player-overlay-actions' }, [retryButton, errorQuality, errorBack]),
      ]),
    ]);

    this.endedTitle = h('h2', { class: 'player-overlay-title', text: 'Finished' });
    this.endedMessage = h('p', { class: 'player-overlay-message' });
    this.nextCount = h('p', { class: 'player-overlay-note' });
    const replayButton = this.overlayButton('Replay', 'rewind', 'btn-primary', () =>
      this.controller.replay()
    );
    const nextButton = this.overlayButton('Next episode', 'forward', 'btn-secondary', () =>
      this.playNext()
    );
    nextButton.dataset.setting = 'next-episode';
    const endedBack = this.overlayButton('Back', 'back', 'btn-secondary', () =>
      this.ctx.router.back()
    );
    this.endedLayer = h('div', { class: 'player-overlay', attrs: { role: 'dialog', hidden: true } }, [
      h('div', { class: 'player-overlay-card' }, [
        h('div', { class: 'player-overlay-icon' }, icon('check-circle', 'icon icon-lg')),
        this.endedTitle,
        this.endedMessage,
        this.nextCount,
        h('div', { class: 'player-overlay-actions' }, [replayButton, nextButton, endedBack]),
      ]),
    ]);

    this.el = h('section', { class: 'screen player-screen' }, [
      this.stage,
      this.subtitleLayer,
      this.bufferingLayer,
      this.sidecarLayer,
      this.chrome,
      this.errorLayer,
      this.endedLayer,
    ]);

    this.applySubtitleStyle(ctx.settings.get());
    this.stage.addEventListener('click', () => this.controller.togglePlay());
    this.controller = new PlayerController(this.stage, this.request, {
      settings: ctx.settings,
      resume: ctx.resume,
      watched: ctx.watched,
    });
    this.applyPlatformMode();
    this.unsubscribeState = this.controller.onChange.on((snapshot) => this.handleSnapshot(snapshot));
    this.unsubscribeSubtitle = this.controller.onSubtitleText.on((text) => this.showCue(text));
    this.unsubscribeSidecar = this.controller.onSidecarStatus.on((status) =>
      this.handleSidecarStatus(status)
    );

    document.addEventListener('visibilitychange', this.handleVisibility);
    this.updateTransport('idle');
    void this.controller.start();
  }

  initialFocus(): HTMLElement | null {
    return this.toggleButton;
  }

  onKey(event: KeyboardEvent): boolean {
    if (this.ctx.modal.isOpen()) return false;
    if (this.overlay === 'ended') this.cancelNextCountdown();
    const code = event.keyCode;
    switch (code) {
      case Key.MEDIA_PLAY_PAUSE:
      case Key.MEDIA_PLAY:
      case Key.MEDIA_PAUSE:
        this.controller.togglePlay();
        return true;
      case Key.MEDIA_STOP:
        this.controller.togglePlay();
        this.showControls();
        return true;
      case Key.MEDIA_FF:
        this.seek(this.seekSeconds);
        return true;
      case Key.MEDIA_REW:
        this.seek(-this.seekSeconds);
        return true;
      case Key.INFO:
        this.openInfo();
        return true;
      case Key.COLOR_RED:
        this.openQuality();
        return true;
      case Key.COLOR_GREEN:
        this.openAudio();
        return true;
      case Key.COLOR_YELLOW:
        this.openSubtitles();
        return true;
      case Key.COLOR_BLUE:
        this.openSpeed();
        return true;
      default:
        break;
    }

    if (code === Key.ENTER) {
      if (!this.controlsVisible) {
        this.showControls(true);
        return true;
      }
      if (this.isTimelineFocused()) {
        this.commitScrub();
        return true;
      }
      return false;
    }
    if (code === Key.UP || code === Key.DOWN) {
      if (!this.controlsVisible) {
        this.showControls(true);
        return true;
      }
      return false;
    }
    if (code === Key.LEFT || code === Key.RIGHT) {
      // While the timeline itself has focus, left/right scrub a preview position instead of
      // applying the fixed seek step. OK jumps; leaving the timeline cancels the preview.
      if (this.isTimelineFocused()) {
        this.scrubBy(code === Key.LEFT ? -1 : 1);
        return true;
      }
      if (!this.controlsVisible) {
        this.seek(code === Key.LEFT ? -this.seekSeconds : this.seekSeconds);
        return true;
      }
      return false;
    }
    return false;
  }

  onBack(): boolean {
    // First Back leaves timeline scrubbing without closing the player: the scrub preview is
    // discarded and focus returns to the control row, where ←/→ resume the fixed seek step.
    if (this.scrubActive) {
      this.endScrub();
      this.ctx.focus.focus(this.toggleButton);
      return true;
    }
    return false;
  }

  destroy(): void {
    this.destroyed = true;
    this.cancelHide();
    this.cancelNextCountdown();
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.clearPlatformMode();
    this.unsubscribeState();
    this.unsubscribeSubtitle();
    this.unsubscribeSidecar();
    this.controller.destroy();
  }

  /**
   * AVPlay is a native player: the TV composites the decoded picture on a plane *behind* the web
   * layer. Any opaque pixel in that area hides the video, which on a real TV looks like "audio but
   * no picture". `html.avplay-mode` makes the web layer transparent while AVPlay owns the screen;
   * the HTML5 fallback keeps the normal opaque background.
   */
  private applyPlatformMode(): void {
    const avplay = this.controller.getKind() === 'avplay';
    document.documentElement.classList.toggle('avplay-mode', avplay);
  }

  private clearPlatformMode(): void {
    document.documentElement.classList.remove('avplay-mode');
  }

  private handleVisibility = (): void => {
    if (!document.hidden || this.destroyed) return;
    this.cancelHide();
    const snapshot = this.snapshot;
    if (snapshot && (snapshot.state === 'playing' || snapshot.state === 'buffering')) {
      this.controller.togglePlay();
    }
  };

  private handleSnapshot(snapshot: PlayerSnapshot): void {
    if (this.destroyed) return;
    this.snapshot = snapshot;
    if (snapshot.adapter !== this.lastAdapterKind) {
      this.lastAdapterKind = snapshot.adapter;
      this.applyPlatformMode();
    }
    this.speedBadge.textContent = speedLabel(snapshot.speed);
    this.qualityBadge.textContent = sourceLabel(snapshot.source);
    this.progressFill.style.width = `${
      snapshot.duration > 0 ? Math.min(100, (snapshot.position / snapshot.duration) * 100) : 0
    }%`;
    if (this.scrubActive) this.updateScrubVisual();
    else this.timeCurrent.textContent = formatTime(snapshot.position);
    this.timeDuration.textContent = snapshot.duration > 0 ? formatTime(snapshot.duration) : '--:--';
    this.updateTimelineAria(snapshot.duration, this.scrubActive ? this.scrubTarget : snapshot.position);

    if (snapshot.state !== this.lastState) {
      this.updateTransport(snapshot.state);
      this.lastState = snapshot.state;
    }

    const showBuffering =
      snapshot.state === 'opening' || snapshot.buffering || snapshot.state === 'buffering';
    this.bufferingLayer.hidden = !showBuffering || this.overlay !== 'none';
    if (showBuffering) {
      this.bufferingLabel.textContent =
        snapshot.state === 'opening'
          ? 'Opening stream…'
          : snapshot.bufferingPercent > 0
            ? `Buffering ${snapshot.bufferingPercent}%`
            : 'Buffering…';
    }

    if (!snapshot.subtitlesEnabled) this.showCue('');

    if (snapshot.state === 'error' && snapshot.error) {
      this.showError(snapshot);
    } else if (snapshot.state === 'ended') {
      this.showEnded(snapshot);
    } else {
      this.hideOverlay();
    }

    if (snapshot.state === 'playing') {
      if (!this.hideTimer && this.controlsVisible && this.overlay === 'none') this.scheduleHide();
    } else if (snapshot.state === 'paused') {
      this.cancelHide();
      this.showControls(false);
    }
  }

  private updateTransport(state: string): void {
    const playing = state === 'playing' || state === 'buffering';
    const iconName = playing ? 'pause' : 'play';
    const label = playing ? 'Pause' : 'Play';
    replaceChildren(this.toggleButton, [icon(iconName), h('span', { text: label })]);
    this.toggleButton.setAttribute('aria-label', label);
    replaceChildren(this.centerToggle, [icon(iconName, 'icon icon-xl')]);
    this.centerToggle.setAttribute('aria-label', label);
  }

  private control(
    ariaLabel: string,
    iconName: string,
    label: string,
    onSelect: () => void
  ): HTMLButtonElement {
    const node = h(
      'button',
      {
        class: 'btn player-control',
        attrs: { type: 'button', 'aria-label': ariaLabel },
        focusable: true,
      },
      [icon(iconName), h('span', { text: label })]
    );
    node.addEventListener('click', onSelect);
    return node;
  }

  private overlayButton(
    label: string,
    iconName: string,
    variant: string,
    onSelect: () => void
  ): HTMLButtonElement {
    const node = h(
      'button',
      {
        class: `btn ${variant}`,
        attrs: { type: 'button' },
        focusable: true,
      },
      [icon(iconName), h('span', { text: label })]
    );
    node.addEventListener('click', onSelect);
    return node;
  }

  private showError(snapshot: PlayerSnapshot): void {
    const first = this.overlay !== 'error';
    this.overlay = 'error';
    this.cancelHide();
    this.showControls(false);
    this.errorLayer.hidden = false;
    this.errorMessage.textContent = snapshot.error || 'Playback failed. Please retry.';
    this.retryNote.textContent =
      snapshot.autoRetryIn > 0
        ? `Retrying automatically in ${snapshot.autoRetryIn}s…`
        : 'Check the network, or choose a different quality using the button below.';
    this.bufferingLayer.hidden = true;
    this.applyFocusability();
    if (first) {
      const retry = this.errorLayer.querySelector<HTMLElement>('[data-focusable]');
      if (retry) this.ctx.focus.focus(retry);
    }
  }

  private showEnded(snapshot: PlayerSnapshot): void {
    const first = this.overlay !== 'ended';
    this.overlay = 'ended';
    this.cancelHide();
    this.showControls(false);
    this.endedLayer.hidden = false;
    const isEpisode = this.request.mode === 'episode';
    this.endedTitle.textContent = isEpisode ? 'Episode finished' : 'Finished';
    this.endedMessage.textContent = isEpisode
      ? `${this.request.subtitle || this.request.title} is complete.`
      : `${this.request.title} is complete.`;
    const hasNext = Boolean(this.nextRequest);
    const next = this.endedLayer.querySelector<HTMLElement>('[data-setting="next-episode"]');
    if (next) next.style.display = hasNext ? '' : 'none';
    if (hasNext && this.ctx.settings.get().autoplayNext) {
      if (first) this.startNextCountdown();
    } else {
      this.cancelNextCountdown();
      this.nextCount.textContent = '';
    }
    this.bufferingLayer.hidden = true;
    this.applyFocusability();
    if (first && !hasNext) {
      const replay = this.endedLayer.querySelector<HTMLElement>('[data-focusable]');
      if (replay) this.ctx.focus.focus(replay);
    }
    if (first && hasNext && !this.ctx.settings.get().autoplayNext) {
      const nextButton = this.endedLayer.querySelector<HTMLElement>('[data-setting="next-episode"]');
      if (nextButton) this.ctx.focus.focus(nextButton);
    }
    if (snapshot.position > 0) this.timeCurrent.textContent = formatTime(snapshot.position);
  }

  private hideOverlay(): void {
    if (this.overlay === 'none') return;
    this.overlay = 'none';
    this.cancelNextCountdown();
    this.errorLayer.hidden = true;
    this.endedLayer.hidden = true;
    this.endedShown = false;
    if (this.controlsVisible) this.applyFocusability();
    const target = this.controlsVisible ? this.toggleButton : this.stage;
    this.ctx.focus.focus(target);
    if (this.snapshot && this.snapshot.state === 'playing') this.scheduleHide();
  }

  private startNextCountdown(): void {
    this.cancelNextCountdown();
    if (!this.nextRequest) return;
    this.nextSeconds = 5;
    this.endedShown = true;
    this.nextCount.textContent = `Next episode in ${this.nextSeconds}s`;
    const focusTarget = this.endedLayer.querySelector<HTMLElement>('[data-setting="next-episode"]');
    if (focusTarget) this.ctx.focus.focus(focusTarget);
    this.nextTimer = window.setInterval(() => {
      this.nextSeconds -= 1;
      if (this.nextSeconds <= 0) {
        this.cancelNextCountdown();
        this.playNext();
        return;
      }
      this.nextCount.textContent = `Next episode in ${this.nextSeconds}s`;
    }, 1000);
  }

  private cancelNextCountdown(): void {
    if (this.nextTimer) window.clearInterval(this.nextTimer);
    this.nextTimer = 0;
    this.nextSeconds = 0;
    if (this.nextCount) this.nextCount.textContent = '';
  }

  private playNext(): void {
    const next = this.nextRequest;
    if (!next) return;
    this.cancelNextCountdown();
    this.ctx.router.replace('player', { request: next, __section: this.section });
  }

  private showControls(focusToggle = false): void {
    this.controlsVisible = true;
    this.el.classList.remove('controls-hidden');
    this.applyFocusability();
    if (focusToggle) this.ctx.focus.focus(this.toggleButton);
    if (this.snapshot && this.snapshot.state === 'playing' && this.overlay === 'none') {
      this.scheduleHide();
    }
  }

  private hideControls(): void {
    if (this.overlay !== 'none' || this.ctx.modal.isOpen()) return;
    this.controlsVisible = false;
    this.el.classList.add('controls-hidden');
    if (this.chrome.contains(document.activeElement)) this.ctx.focus.focus(this.stage);
    this.applyFocusability();
  }

  private applyFocusability(): void {
    const enabled = this.controlsVisible && this.overlay === 'none';
    for (const node of Array.from(
      this.chrome.querySelectorAll<HTMLElement>('[data-focusable]')
    )) {
      if (enabled) node.removeAttribute('data-focus-hidden');
      else node.setAttribute('data-focus-hidden', 'true');
    }
  }

  private scheduleHide(): void {
    this.cancelHide();
    if (this.overlay !== 'none' || this.ctx.modal.isOpen()) return;
    if (this.scrubActive || this.isTimelineFocused()) return;
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = 0;
      if (this.snapshot && this.snapshot.state === 'playing') this.hideControls();
    }, 5000);
  }

  private cancelHide(): void {
    if (this.hideTimer) window.clearTimeout(this.hideTimer);
    this.hideTimer = 0;
  }

  private seek(deltaSeconds: number): void {
    this.cancelHide();
    this.showControls(false);
    this.controller.seekBy(deltaSeconds);
    if (this.scrubActive) {
      this.scrubTarget = this.snapshot ? this.snapshot.position : this.scrubTarget;
      this.updateScrubVisual();
    }
    if (this.snapshot && this.snapshot.state === 'playing') this.scheduleHide();
  }

  /* --------------------------------------------------------------- timeline */

  private isTimelineFocused(): boolean {
    return document.activeElement === this.timeline;
  }

  private beginScrub(): void {
    if (this.destroyed || this.overlay !== 'none') return;
    this.cancelHide();
    this.showControls(false);
    if (!this.scrubActive) {
      this.scrubActive = true;
      this.scrubTarget = this.snapshot ? this.snapshot.position : 0;
    }
    this.el.classList.add('is-scrubbing');
    this.updateScrubVisual();
  }

  private endScrub(): void {
    if (!this.scrubActive) return;
    this.scrubActive = false;
    this.scrubTarget = this.snapshot ? this.snapshot.position : 0;
    this.el.classList.remove('is-scrubbing');
    this.updateScrubVisual();
    if (this.snapshot && this.snapshot.state === 'playing' && this.overlay === 'none') {
      this.scheduleHide();
    }
  }

  /** Duration-proportional step, deliberately independent of the fixed seek step. */
  private scrubBy(direction: -1 | 1): void {
    if (!this.snapshot) return;
    if (!this.scrubActive) this.beginScrub();
    this.scrubTarget = moveScrubTarget(this.scrubTarget, direction, this.snapshot.duration);
    this.updateScrubVisual();
  }

  private commitScrub(): void {
    if (!this.scrubActive || !this.snapshot) return;
    const target = clampPosition(this.scrubTarget, this.snapshot.duration);
    this.scrubTarget = target;
    this.controller.seekTo(target);
    this.updateScrubVisual();
  }

  private updateScrubVisual(): void {
    const snapshot = this.snapshot;
    const duration = snapshot ? snapshot.duration : 0;
    const target = this.scrubActive ? this.scrubTarget : snapshot ? snapshot.position : 0;
    const percent = duration > 0 ? Math.min(100, Math.max(0, (target / duration) * 100)) : 0;
    this.scrubFill.style.width = `${percent}%`;
    this.scrubHandle.style.left = `${percent}%`;
    this.timeCurrent.classList.toggle('is-scrubbing', this.scrubActive);
    if (this.scrubActive) this.timeCurrent.textContent = formatTime(target);
    this.updateTimelineAria(duration, target);
  }

  private updateTimelineAria(duration: number, position: number): void {
    const max = duration > 0 ? Math.round(duration) : 0;
    const now = Math.min(max, Math.max(0, Math.round(position)));
    this.timeline.setAttribute('aria-valuemax', String(max));
    this.timeline.setAttribute('aria-valuenow', String(now));
    this.timeline.setAttribute('aria-valuetext', formatTime(now));
  }

  private handleTimelineClick(event: MouseEvent): void {
    if (event.detail > 0 && this.snapshot && this.snapshot.duration > 0) {
      const rect = this.timeline.getBoundingClientRect();
      if (rect.width > 0) {
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        this.scrubActive = true;
        this.scrubTarget = ratio * this.snapshot.duration;
        this.el.classList.add('is-scrubbing');
        this.commitScrub();
        if (document.activeElement !== this.timeline) this.ctx.focus.focus(this.timeline, false);
        return;
      }
    }
    // Remote OK / keyboard activation has detail === 0: commit the scrubbed position.
    this.commitScrub();
  }

  private openQuality(): void {
    this.prepareMenu();
    const sources = sortSources(this.request.sources);
    this.ctx.modal.menu({
      title: 'Quality',
      subtitle: 'Each option is a separate stream; playback resumes at the current position.',
      items: sources.map((source) => ({
        label: sourceLabel(source),
        detail: `${source.type ? source.type.toUpperCase() : 'Stream'}${isTrailerSource(source) ? ' · Trailer' : ''}`,
        selected: this.snapshot ? source.id === this.snapshot.source.id : false,
        onSelect: () => {
          this.controller.switchSource(source);
          this.showControls(false);
        },
      })),
      emptyLabel: 'No streams are available for this title.',
    });
  }

  private openAudio(): void {
    this.prepareMenu();
    const tracks = (this.snapshot ? this.snapshot.tracks : []).filter(
      (track) => track.type === 'AUDIO'
    );
    if (!tracks.length) {
      this.ctx.modal.alert(
        'Audio tracks',
        'The TV did not report alternative audio tracks for this stream. It may still play its default audio track.'
      );
      return;
    }
    this.ctx.modal.menu({
      title: 'Audio track',
      subtitle: 'Tracks reported by the TV for this stream.',
      items: tracks.map((track) => ({
        label: track.label,
        detail: track.language && track.language !== 'und' ? track.language : 'Audio',
        selected: this.snapshot ? this.snapshot.selectedAudio === track.index : false,
        onSelect: () => this.controller.selectAudio(track.index),
      })),
    });
  }

  private openSubtitles(): void {
    this.prepareMenu();
    const tracks = (this.snapshot ? this.snapshot.tracks : []).filter(
      (track) => track.type === 'TEXT'
    );
    if (!tracks.length) {
      if (this.controller.subtitleState() === 'ready') {
        const enabled = Boolean(this.snapshot && this.snapshot.subtitlesEnabled);
        const scanInfo = this.subtitleScanDetail();
        this.ctx.modal.menu({
          title: 'Subtitles',
          subtitle:
            'This episode only carries ASS/SSA subtitles, so the app reads them out of the video and draws them itself.',
          items: [
            {
              label: 'Off',
              detail: 'Hide subtitles',
              selected: !enabled,
              onSelect: () => this.controller.setSubtitlesEnabled(false),
            },
            {
              label: 'Embedded ASS/SSA',
              detail: 'Read from the video, shown by the app',
              selected: enabled,
              onSelect: () => this.controller.setSubtitlesEnabled(true),
            },
            ...(scanInfo
              ? [
                  {
                    label: 'Background scan',
                    detail: scanInfo,
                    disabled: true,
                    onSelect: () => undefined,
                  },
                ]
              : []),
          ],
        });
        return;
      }
      this.openMissingSubtitles();
      return;
    }
    const items = [
      {
        label: 'Off',
        detail: 'Hide subtitles',
        selected: this.snapshot ? !this.snapshot.subtitlesEnabled : false,
        onSelect: () => this.controller.setSubtitlesEnabled(false),
      },
      ...tracks.map((track) => ({
        label: track.label,
        detail: track.language && track.language !== 'und' ? track.language : 'Subtitle',
        selected: Boolean(
          this.snapshot && this.snapshot.subtitlesEnabled && this.snapshot.selectedText === track.index
        ),
        onSelect: () => this.controller.selectText(track.index),
      })),
    ];
    this.ctx.modal.menu({
      title: 'Subtitles',
      subtitle: 'Cues are timed by the TV and drawn by the app, so your appearance settings apply.',
      items,
    });
  }

  /**
   * Explains the ASS/SSA limitation without pretending the stream is broken, and offers the
   * extraction fallback the controller runs against the container itself.
   */
  private openMissingSubtitles(): void {
    const state = this.controller.subtitleState();

    if (state === 'working') {
      const mode = this.controller.subtitleScanMode();
      const indexed = mode === 'indexed' || mode === null;
      const stats = this.controller.subtitleScanStats();
      const body = h('div', { class: 'modal-text' }, [
        h('p', {
          text:
            'This video keeps its subtitles inside the file in ASS/SSA format. Samsung AVPlay cannot list that kind of track, so the app is reading the video and converting it now.',
        }),
        h('p', {
          text: indexed
            ? 'The app reads only the part of the file around your playhead, so the first lines arrive within seconds and playback keeps priority. It never downloads the video a second time in full.'
            : 'The video server did not allow partial reads, so the app is streaming the file once more at a reduced rate. Subtitles appear as they are found and playback keeps priority.',
        }),
        stats
          ? h('p', {
              class: 'player-info-note',
              text: `Read so far: ${formatScanBytes(stats.bytesRead)} in ${
                stats.requests
              } request${stats.requests === 1 ? '' : 's'}.`,
            })
          : null,
      ]);
      this.ctx.modal.open({
        title: 'Preparing subtitles',
        width: 'medium',
        body,
        actions: [{ label: 'Close', primary: true, onSelect: () => undefined }],
      });
      return;
    }

    const failed = state === 'failed';
    const message = this.controller.subtitleStateMessage();
    const body = h('div', { class: 'modal-text' }, [
      h('p', {
        text: failed
          ? 'The app could not prepare subtitles from this video.'
          : 'This stream reports no subtitle track the TV can use.',
      }),
      failed && message ? h('p', { class: 'player-info-note', text: message }) : null,
      h('p', {
        text:
          'ASS/SSA subtitles are common in high-quality Persian releases. Samsung AVPlay on Tizen 6.0 only accepts SRT-style text and hides ASS tracks completely.',
      }),
      h('p', {
        text:
          'The app can read the ASS/SSA text out of the video file and show it here. If the source really has no subtitles, choose another quality instead.',
      }),
    ]);

    this.ctx.modal.open({
      title: 'Subtitles unavailable',
      width: 'medium',
      body,
      actions: [
        {
          label: 'Prepare subtitles',
          primary: true,
          onSelect: () => this.controller.retrySubtitleExtraction(),
        },
        { label: 'Choose quality', onSelect: () => this.openQuality() },
        { label: 'Close', onSelect: () => undefined },
      ],
      focusAction: 0,
    });
  }

  private openSpeed(): void {
    this.prepareMenu();
    this.ctx.modal.menu({
      title: 'Playback speed',
      subtitle: 'AVPlay supports these rates for progressive HTTP streams.',
      items: SPEEDS.map((speed) => ({
        label: speedLabel(speed),
        detail: speed === 1 ? 'Normal speed' : `${speed}× faster`,
        selected: Boolean(this.snapshot && this.snapshot.speed === speed),
        onSelect: () => this.controller.setSpeed(speed),
      })),
    });
  }

  private openInfo(): void {
    this.prepareMenu();
    const snapshot = this.snapshot;
    const tracks = snapshot ? snapshot.tracks : [];
    const rows: Array<[string, string]> = [
      ['State', snapshot ? snapshot.state : 'starting'],
      ['Position', `${formatTime(snapshot ? snapshot.position : 0)} / ${formatTime(snapshot ? snapshot.duration : 0)}`],
      ['Player', snapshot && snapshot.adapter === 'avplay' ? 'Samsung AVPlay' : 'HTML5 video'],
      ['Source', sourceLabel(this.request.source)],
      ['Container', this.request.source.type ? this.request.source.type.toUpperCase() : 'unknown'],
      ['Host', this.hostLabel(this.request.source.url)],
      ['Audio tracks', String(tracks.filter((track) => track.type === 'AUDIO').length)],
      ['Subtitle tracks', String(tracks.filter((track) => track.type === 'TEXT').length)],
      ['Subtitle source', this.subtitleSourceLabel(tracks)],
      ['Subtitles', snapshot && snapshot.subtitlesEnabled ? 'on' : 'off'],
      ['Speed', snapshot ? speedLabel(snapshot.speed) : '1×'],
    ];
    const body = h('div', { class: 'player-info' }, rows.map(([label, value]) =>
      h('div', { class: 'player-info-row' }, [
        h('span', { class: 'player-info-label', text: label }),
        h('span', { class: 'player-info-value', text: value }),
      ])
    ));
    body.appendChild(
      h('p', {
        class: 'player-info-note',
        text:
          'Embedded subtitle styling is controlled by the TV. The player can choose tracks but cannot restyle them.',
      })
    );
    this.ctx.modal.open({
      title: 'Playback info',
      width: 'medium',
      body,
      actions: [{ label: 'Close', primary: true, onSelect: () => undefined }],
      focusAction: 0,
    });
  }

  private prepareMenu(): void {
    this.cancelHide();
    this.showControls(false);
  }

  private hostLabel(url: string): string {
    try {
      return new URL(url).hostname;
    } catch (error) {
      return 'unknown';
    }
  }

  private subtitleSourceLabel(tracks: Array<{ type: string }>): string {
    if (tracks.some((track) => track.type === 'TEXT')) return 'Embedded (TV track)';
    const state = this.controller.subtitleState();
    const mode = this.controller.subtitleScanMode();
    if (state === 'ready') {
      return mode === 'sequential'
        ? 'Read from the video (ASS/SSA, full scan)'
        : 'Read from the video (ASS/SSA)';
    }
    if (state === 'working') return 'Reading the video…';
    if (state === 'failed') return 'Not available';
    return 'None reported';
  }

  /** Human-readable scan metrics for the subtitle menu; never used as a fake percentage. */
  private subtitleScanDetail(): string | null {
    const stats = this.controller.subtitleScanStats();
    if (!stats) return null;
    const parts: string[] = [];
    parts.push(`${formatScanBytes(stats.bytesRead)} read`);
    parts.push(`${stats.requests} request${stats.requests === 1 ? '' : 's'}`);
    if (stats.firstCueMs !== null) {
      parts.push(`first lines in ${(stats.firstCueMs / 1000).toFixed(1)}s`);
    }
    if (stats.mode === 'sequential' && !stats.complete) {
      parts.push('full-file fallback');
    }
    return parts.join(' · ');
  }

  private showCue(text: string): void {
    const settings = this.ctx.settings.get();
    const visible = Boolean(text) && settings.subtitleEnabled;
    this.subtitleLayer.hidden = !visible;
    this.subtitleCue.textContent = visible ? text : '';
  }

  private handleSidecarStatus(status: SubtitleSidecarStatus): void {
    if (this.destroyed) return;
    const previous = this.sidecarNotice;
    this.sidecarNotice = status.state;

    if (status.state === 'working') {
      if (status.mode === 'sequential' && status.percent > 0) {
        // The fallback genuinely streams the whole file, so its real percentage is honest.
        const percent = Math.max(0, Math.min(99, status.percent));
        this.sidecarLayer.hidden = false;
        this.sidecarLayer.classList.remove('sidecar-indeterminate');
        this.sidecarLabel.textContent = `${percent}% · ${formatScanBytes(status.bytesRead || 0)}`;
        this.sidecarFill.style.width = `${percent}%`;
      } else {
        // Indexed scan: no full-file percentage exists, so show an indeterminate indicator and
        // the real amount of data read instead of a made-up number.
        this.sidecarLayer.hidden = false;
        this.sidecarLayer.classList.add('sidecar-indeterminate');
        this.sidecarFill.style.width = '';
        const phase = status.phase === 'metadata' ? 'reading index…' : 'first lines…';
        const bytes = status.bytesRead ? ` · ${formatScanBytes(status.bytesRead)}` : '';
        this.sidecarLabel.textContent = `${phase}${bytes}`;
      }
      if (previous !== 'working') {
        this.ctx.toast('Preparing subtitles from this video.', 'info', 4500);
      }
      return;
    }

    this.sidecarLayer.hidden = true;
    this.sidecarLayer.classList.remove('sidecar-indeterminate');
    if (status.state === 'ready' && previous !== 'ready') {
      this.ctx.toast('Subtitles loaded from the video.', 'success', 4000);
    }
  }

  private applySubtitleStyle(settings: AppSettings): void {
    this.subtitleCue.style.fontSize = `${settings.subtitleFontSize}px`;
    this.subtitleCue.style.color = settings.subtitleTextColor;
    this.subtitleCue.style.backgroundColor = rgba(
      settings.subtitleBackground,
      settings.subtitleBackgroundOpacity
    );
    const width = settings.subtitleBorderWidth;
    this.subtitleCue.style.textShadow = width
      ? [
          `-${width}px 0 ${settings.subtitleBorderColor}`,
          `${width}px 0 ${settings.subtitleBorderColor}`,
          `0 -${width}px ${settings.subtitleBorderColor}`,
          `0 ${width}px ${settings.subtitleBorderColor}`,
        ].join(', ')
      : 'none';
  }
}
