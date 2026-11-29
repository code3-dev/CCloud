import { Direction } from './keys';
import { Emitter } from './events';

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface FocusScope {
  root: HTMLElement;
  last: HTMLElement | null;
  /** Element to focus when the scope is pushed/re-shown, if still valid. */
  preferred: HTMLElement | null;
}

const FOCUSABLE = '[data-focusable]:not([data-disabled="true"])';

function centerX(rect: RectLike): number {
  return (rect.left + rect.right) / 2;
}

function centerY(rect: RectLike): number {
  return (rect.top + rect.bottom) / 2;
}

function overlap(startA: number, endA: number, startB: number, endB: number): number {
  return Math.max(0, Math.min(endA, endB) - Math.max(startA, startB));
}

/**
 * Distance from a point to an interval, or 0 when the point lies inside it.
 *
 * Using the interval instead of its centre is what makes wide controls (a full-width
 * seek bar) win over a small button far away on another row: the bar really is aligned
 * with the focused control, even though their centre points differ.
 */
function intervalGap(start: number, end: number, point: number): number {
  if (point < start) return start - point;
  if (point > end) return point - end;
  return 0;
}

/**
 * Pure geometric navigation used by the TV focus manager.
 *
 * Candidates must be strictly in the requested direction (a tiny tolerance absorbs borders).
 * Score favours alignment on the perpendicular axis, so a 6-column poster grid and a vertical
 * sidebar both navigate predictably with the same code.
 */
export function pickInDirection(
  current: RectLike,
  candidates: RectLike[],
  direction: Direction
): number {
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  const currentCenterX = centerX(current);
  const currentCenterY = centerY(current);

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    let primary = 0;
    let perpendicular = 0;
    let aligned = 0;

    if (direction === 'right') {
      if (candidate.left < current.right - 4) continue;
      primary = Math.max(0, centerX(candidate) - currentCenterX);
      perpendicular = intervalGap(candidate.top, candidate.bottom, currentCenterY);
      aligned = overlap(current.top, current.bottom, candidate.top, candidate.bottom);
    } else if (direction === 'left') {
      if (candidate.right > current.left + 4) continue;
      primary = Math.max(0, currentCenterX - centerX(candidate));
      perpendicular = intervalGap(candidate.top, candidate.bottom, currentCenterY);
      aligned = overlap(current.top, current.bottom, candidate.top, candidate.bottom);
    } else if (direction === 'down') {
      if (candidate.top < current.bottom - 4) continue;
      primary = Math.max(0, centerY(candidate) - currentCenterY);
      perpendicular = intervalGap(candidate.left, candidate.right, currentCenterX);
      aligned = overlap(current.left, current.right, candidate.left, candidate.right);
    } else {
      if (candidate.bottom > current.top + 4) continue;
      primary = Math.max(0, currentCenterY - centerY(candidate));
      perpendicular = intervalGap(candidate.left, candidate.right, currentCenterX);
      aligned = overlap(current.left, current.right, candidate.left, candidate.right);
    }

    if (primary <= 0) continue;

    const score = primary + perpendicular * 3.2 - (aligned > 8 ? 60 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }

  return best;
}

/**
 * Scroll offset for a directional press that found no focusable target.
 *
 * Long read-only blocks (the About card, notes under a rail) contain no focusable element, so
 * geometric navigation can never reach them. Instead of dead-ending, the nearest scroll host
 * pages by ~60% of its height. Returns null when the container cannot move any further, which
 * lets the caller keep the key unhandled.
 */
export function edgeScrollTarget(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  direction: Direction
): number | null {
  if (direction !== 'up' && direction !== 'down') return null;
  const max = Math.max(0, scrollHeight - clientHeight);
  if (max <= 0) return null;
  const step = Math.max(120, Math.round(clientHeight * 0.6));
  const next =
    direction === 'down' ? Math.min(max, scrollTop + step) : Math.max(0, scrollTop - step);
  if (Math.abs(next - scrollTop) < 1) return null;
  return next;
}

/** Nearest ancestor that actually scrolls vertically (the `.screen-host` in this app). */
export function scrollableAncestor(element: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = element.parentElement;
  while (node && node !== document.body) {
    const style = window.getComputedStyle(node);
    const scrolls = style.overflowY === 'auto' || style.overflowY === 'scroll' || style.overflowY === 'overlay';
    if (scrolls && node.scrollHeight > node.clientHeight + 1) return node;
    node = node.parentElement;
  }
  return null;
}

/** Set a scroll offset immediately, ignoring a `scroll-behavior: smooth` on the container. */
export function setScrollTop(host: HTMLElement, top: number): void {
  const inline = host.style.scrollBehavior;
  host.style.scrollBehavior = 'auto';
  host.scrollTop = top;
  host.style.scrollBehavior = inline;
}

export function isVisible(element: HTMLElement): boolean {
  if (!element.isConnected) return false;
  if (element.getAttribute('data-focus-hidden') === 'true') return false;
  if (element.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(element);
  return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
}

/**
 * Central focus manager. Screens and modals push scopes; only the top scope is navigable.
 * Focus is real DOM focus (not a CSS class), so `:focus` styling, scroll and accessibility agree.
 */
export class FocusManager {
  readonly onFocusChange = new Emitter<HTMLElement>();
  private scopes: FocusScope[] = [];

  constructor(private readonly root: HTMLElement) {
    document.addEventListener('focusin', this.handleFocusIn);
  }

  destroy(): void {
    document.removeEventListener('focusin', this.handleFocusIn);
    this.scopes = [];
  }

  private handleFocusIn = (event: FocusEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target || !target.matches || !target.matches('[data-focusable]')) return;
    const scope = this.scope();
    if (!scope || !scope.root.contains(target)) return;
    scope.last = target;
    this.onFocusChange.emit(target);
  };

  private scope(): FocusScope | null {
    return this.scopes.length ? this.scopes[this.scopes.length - 1] : null;
  }

  pushScope(root: HTMLElement, preferred?: HTMLElement | null): void {
    const scope: FocusScope = { root, last: null, preferred: preferred || null };
    this.scopes.push(scope);
    const target =
      preferred && isVisible(preferred) ? preferred : this.firstFocusable(root);
    if (target) this.focus(target);
  }

  popScope(): void {
    if (!this.scopes.length) return;
    this.scopes.pop();
    const scope = this.scope();
    if (!scope) return;
    const preferred =
      scope.last && isVisible(scope.last)
        ? scope.last
        : scope.preferred && isVisible(scope.preferred)
          ? scope.preferred
          : null;
    const target = preferred || this.firstFocusable(scope.root);
    if (target) this.focus(target);
  }

  clearScopes(): void {
    this.scopes = [];
  }

  current(): HTMLElement | null {
    const scope = this.scope();
    if (!scope) return null;
    const active = document.activeElement as HTMLElement | null;
    if (
      active &&
      active.matches &&
      active.matches(FOCUSABLE) &&
      scope.root.contains(active) &&
      isVisible(active)
    ) {
      return active;
    }
    if (scope.last && scope.last.isConnected && isVisible(scope.last)) return scope.last;
    return this.firstFocusable(scope.root);
  }

  focus(element: HTMLElement | null, scroll = true): boolean {
    if (!element || !isVisible(element)) return false;
    try {
      element.focus({ preventScroll: true });
    } catch (error) {
      element.focus();
    }
    const scope = this.scope();
    if (scope && scope.root.contains(element)) scope.last = element;
    if (scroll) this.ensureVisible(element);
    this.onFocusChange.emit(element);
    return true;
  }

  focusFirst(root?: HTMLElement): boolean {
    const scope = this.scope();
    const host = root || (scope ? scope.root : this.root);
    return this.focus(this.firstFocusable(host));
  }

  refresh(): void {
    const scope = this.scope();
    if (!scope) return;
    const current = this.current();
    if (current) {
      this.focus(current, false);
      return;
    }
    this.focus(this.firstFocusable(scope.root));
  }

  move(direction: Direction): boolean {
    const scope = this.scope();
    if (!scope) return false;
    const current = this.current();
    const all = this.focusables(scope.root);
    if (!all.length) return false;
    if (!current) {
      this.focus(all[0]);
      return true;
    }
    // Vertical navigation inside a scrolling page stays in that page. The fixed sidebar sits
    // beside the scroll host and can overlap the last content row geometrically; letting it win
    // a "down" press would capture focus and leave the rest of the page unreachable.
    const host = scrollableAncestor(current);
    const nodes =
      host && (direction === 'up' || direction === 'down')
        ? all.filter((node) => host.contains(node))
        : all;
    const currentIndex = nodes.indexOf(current);
    if (currentIndex < 0) {
      this.focus(nodes[0] || all[0]);
      return true;
    }
    const rects = nodes.map((node) => node.getBoundingClientRect());
    const targetIndex = pickInDirection(rects[currentIndex], rects, direction);
    if (targetIndex >= 0) return this.focus(nodes[targetIndex]);
    return this.scrollAtEdge(current, direction);
  }

  /**
   * Nothing focusable lies in that direction: page the scroll host so content below the last
   * control (About, disclaimers, card tails) is still reachable with the remote.
   */
  private scrollAtEdge(current: HTMLElement, direction: Direction): boolean {
    const host = scrollableAncestor(current);
    if (!host) return false;
    const next = edgeScrollTarget(host.scrollTop, host.scrollHeight, host.clientHeight, direction);
    if (next === null) return false;
    setScrollTop(host, next);
    return true;
  }

  activate(): boolean {
    const current = this.current();
    if (!current || current.getAttribute('data-disabled') === 'true') return false;
    current.click();
    return true;
  }

  ensureVisible(element: HTMLElement): void {
    try {
      element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
    } catch (error) {
      /* older engines: no options object */
      try {
        element.scrollIntoView(false);
      } catch (ignored) {
        /* ignore */
      }
    }
  }

  focusables(root: HTMLElement): HTMLElement[] {
    const all = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
    return all.filter(isVisible);
  }

  private firstFocusable(root: HTMLElement): HTMLElement | null {
    const nodes = this.focusables(root);
    return nodes.length ? nodes[0] : null;
  }
}
