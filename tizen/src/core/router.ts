import { Emitter } from './events';
import type { AppServices, RouteParams, ScreenContext } from './context';
import { scrollableAncestor, setScrollTop, type FocusManager } from './focus';

export interface Screen {
  /** Root node of the screen, appended to the router host. */
  el: HTMLElement;
  /** Element to focus when the screen is first shown (may be a loading placeholder). */
  initialFocus?(): HTMLElement | null;
  /** Return true when the screen consumed the key. */
  onKey?(event: KeyboardEvent): boolean;
  /** Return true when the screen handled back itself (e.g. closed a local panel). */
  onBack?(): boolean;
  onShow?(): void;
  onHide?(): void;
  destroy(): void;
}

export type ScreenFactory = (context: ScreenContext) => Screen;

export interface RouteDefinition {
  factory: ScreenFactory;
  section: string;
}

interface RouterEntry {
  name: string;
  params: RouteParams;
  screen: Screen;
  definition: RouteDefinition;
}

function sectionOf(entry: RouterEntry): string {
  const override = entry.params.__section;
  return typeof override === 'string' && override ? override : entry.definition.section;
}

export interface RouteChange {
  name: string;
  section: string;
  depth: number;
}

/**
 * Stack-based screen router. The previous screen stays mounted but hidden, which makes back
 * navigation instant and lets the focus manager restore the exact card the user came from.
 */
export class Router {
  readonly onChange = new Emitter<RouteChange>();
  private routes = new Map<string, RouteDefinition>();
  private stack: RouterEntry[] = [];
  private services: AppServices | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly focus: FocusManager,
    private readonly scopeRoot: HTMLElement
  ) {}

  bind(services: AppServices): void {
    this.services = services;
  }

  register(name: string, factory: ScreenFactory, section = name): void {
    this.routes.set(name, { factory, section });
  }

  start(name: string, params: RouteParams = {}): void {
    this.reset(name, params);
  }

  reset(name: string, params: RouteParams = {}): void {
    for (let index = this.stack.length - 1; index >= 0; index -= 1) {
      this.stack[index].screen.destroy();
    }
    this.stack = [];
    this.host.textContent = '';
    this.focus.clearScopes();
    this.push(name, params, true);
  }

  push(name: string, params: RouteParams = {}, force = false): Screen | null {
    if (!this.services) return null;
    const definition = this.routes.get(name);
    if (!definition) {
      console.error(`[router] unknown route: ${name}`);
      return null;
    }
    if (!force) {
      const top = this.stack[this.stack.length - 1];
      if (top) {
        top.screen.onHide?.();
        top.screen.el.style.display = 'none';
        top.screen.el.setAttribute('aria-hidden', 'true');
      }
    }

    const context: ScreenContext = { ...this.services, params };
    const screen = definition.factory(context);
    this.host.appendChild(screen.el);
    this.stack.push({ name, params, screen, definition });

    // Every screen starts at its own top: a detail page must open on the poster/synopsis row,
    // not at whatever offset the previous screen was last scrolled to.
    const scrollHost = scrollableAncestor(screen.el);
    if (scrollHost) setScrollTop(scrollHost, 0);

    const preferred = screen.initialFocus ? screen.initialFocus() : null;
    this.focus.pushScope(this.scopeRoot, preferred);
    const entry = this.stack[this.stack.length - 1];
    this.onChange.emit({
      name,
      section: sectionOf(entry),
      depth: this.stack.length,
    });
    return screen;
  }

  /** Swap the current screen without growing the stack (used for episode auto-advance). */
  replace(name: string, params: RouteParams = {}): Screen | null {
    if (!this.stack.length) return this.push(name, params, true);
    const top = this.stack.pop();
    if (top) {
      top.screen.destroy();
      if (top.screen.el.parentNode) top.screen.el.parentNode.removeChild(top.screen.el);
    }
    this.focus.popScope();
    return this.push(name, params, true);
  }

  back(): boolean {
    if (this.stack.length > 1) {
      const entry = this.stack.pop();
      if (entry) {
        entry.screen.destroy();
        if (entry.screen.el.parentNode) entry.screen.el.parentNode.removeChild(entry.screen.el);
      }
      const previous = this.stack[this.stack.length - 1];
      if (previous) {
        previous.screen.el.style.display = '';
        previous.screen.el.removeAttribute('aria-hidden');
      }
      this.focus.popScope();
      if (previous) {
        previous.screen.onShow?.();
        this.onChange.emit({
          name: previous.name,
          section: sectionOf(previous),
          depth: this.stack.length,
        });
      }
      return true;
    }
    return false;
  }

  current(): Screen | null {
    const entry = this.stack[this.stack.length - 1];
    return entry ? entry.screen : null;
  }

  currentName(): string {
    const entry = this.stack[this.stack.length - 1];
    return entry ? entry.name : '';
  }

  currentSection(): string {
    const entry = this.stack[this.stack.length - 1];
    return entry ? sectionOf(entry) : '';
  }

  depth(): number {
    return this.stack.length;
  }

  destroy(): void {
    for (let index = this.stack.length - 1; index >= 0; index -= 1) {
      this.stack[index].screen.destroy();
    }
    this.stack = [];
  }

}
