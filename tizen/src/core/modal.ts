import { Child, append, clear, h, icon } from './dom';
import { FocusManager } from './focus';

export interface ModalAction {
  label: string;
  primary?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface ModalOptions {
  title: string;
  subtitle?: string;
  body?: Child | Child[];
  actions?: ModalAction[];
  dismissible?: boolean;
  width?: 'small' | 'medium' | 'large';
  initialFocus?: HTMLElement;
  focusAction?: number;
  onClose?: () => void;
}

export interface ModalHandle {
  close(): void;
  panel: HTMLElement;
}

export interface MenuItem {
  label: string;
  detail?: string;
  selected?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export class ModalManager {
  private current: {
    backdrop: HTMLElement;
    panel: HTMLElement;
    dismissible: boolean;
    onClose?: () => void;
    closed: boolean;
  } | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly focus: FocusManager
  ) {}

  isOpen(): boolean {
    return Boolean(this.current);
  }

  open(options: ModalOptions): ModalHandle {
    if (this.current) this.close();

    const dismissible = options.dismissible !== false;
    const panel = h('div', {
      class: `modal modal-${options.width || 'medium'}`,
      attrs: { role: 'dialog', 'aria-modal': 'true' },
    });
    const backdrop = h('div', { class: 'modal-backdrop' }, panel);

    const closeButton = h(
      'button',
      {
        class: 'modal-close',
        attrs: { type: 'button', 'aria-label': 'Close' },
        focusable: true,
      },
      icon('close')
    );

    const header = h('div', { class: 'modal-header' }, [
      h('div', { class: 'modal-heading' }, [
        h('h2', { class: 'modal-title', text: options.title }),
        options.subtitle ? h('p', { class: 'modal-subtitle', text: options.subtitle }) : null,
      ]),
      closeButton,
    ]);

    const body = h('div', { class: 'modal-body' });
    append(body, options.body);

    const actionNodes: HTMLElement[] = [];
    const footer = options.actions?.length ? h('div', { class: 'modal-actions' }) : null;
    if (footer && options.actions) {
      for (const action of options.actions) {
        const button = h('button', {
          class: `btn ${action.primary ? 'btn-primary' : 'btn-secondary'}${
            action.danger ? ' btn-danger' : ''
          }`,
          text: action.label,
          attrs: { type: 'button' },
          focusable: true,
        });
        button.addEventListener('click', () => {
          this.close(false);
          action.onSelect();
        });
        actionNodes.push(button);
        footer.appendChild(button);
      }
    }

    panel.appendChild(header);
    panel.appendChild(body);
    if (footer) panel.appendChild(footer);
    this.host.appendChild(backdrop);

    const state = {
      backdrop,
      panel,
      dismissible,
      onClose: options.onClose,
      closed: false,
    };
    this.current = state;

    closeButton.addEventListener('click', () => this.close());
    closeButton.style.display = dismissible ? '' : 'none';
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop && dismissible) this.close();
    });

    const bodyFocusable = Array.from(body.querySelectorAll<HTMLElement>('[data-focusable]')).filter(
      (node) => !node.hasAttribute('data-disabled')
    );
    const preferred =
      options.initialFocus ||
      actionNodes[options.focusAction === undefined ? 0 : options.focusAction] ||
      bodyFocusable[0] ||
      actionNodes[0] ||
      closeButton;

    this.focus.pushScope(panel, preferred);
    return {
      panel,
      close: () => this.close(),
    };
  }

  back(): boolean {
    if (!this.current) return false;
    if (this.current.dismissible) this.close();
    return true;
  }

  close(notify = true): void {
    const state = this.current;
    if (!state || state.closed) return;
    state.closed = true;
    this.current = null;
    if (state.backdrop.parentNode) state.backdrop.parentNode.removeChild(state.backdrop);
    this.focus.popScope();
    if (notify && state.onClose) state.onClose();
  }

  alert(title: string, message: string): void {
    this.open({
      title,
      body: h('p', { class: 'modal-text', text: message }),
      actions: [{ label: 'Close', primary: true, onSelect: () => undefined }],
      width: 'small',
    });
  }

  confirm(options: {
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
  }): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean): void => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      this.open({
        title: options.title,
        body: h('p', { class: 'modal-text', text: options.message }),
        width: 'small',
        actions: [
          {
            label: options.cancelLabel || 'Cancel',
            onSelect: () => finish(false),
          },
          {
            label: options.confirmLabel || 'Confirm',
            primary: !options.danger,
            danger: options.danger,
            onSelect: () => finish(true),
          },
        ],
        focusAction: 0,
        onClose: () => finish(false),
      });
    });
  }

  /** A remote-friendly choice list. Selecting an item closes the modal and invokes its callback. */
  menu(options: {
    title: string;
    subtitle?: string;
    items: MenuItem[];
    emptyLabel?: string;
  }): void {
    if (!options.items.length) {
      this.alert(options.title, options.emptyLabel || 'No options are available.');
      return;
    }
    let initial: HTMLElement | null = null;
    const list = h('div', { class: 'menu-list' });
    for (const item of options.items) {
      const row = h(
        'button',
        {
          class: `menu-item${item.selected ? ' is-selected' : ''}`,
          attrs: {
            type: 'button',
            'aria-disabled': item.disabled ? 'true' : undefined,
            'data-disabled': item.disabled ? 'true' : undefined,
          },
          focusable: !item.disabled,
        },
        [
          h('span', { class: 'menu-check' }, item.selected ? icon('check') : null),
          h('span', { class: 'menu-labels' }, [
            h('span', { class: 'menu-label', text: item.label }),
            item.detail ? h('span', { class: 'menu-detail', text: item.detail }) : null,
          ]),
        ]
      );
      if (!item.disabled && (item.selected || !initial)) initial = row;
      row.addEventListener('click', () => {
        if (item.disabled) return;
        this.close();
        item.onSelect();
      });
      list.appendChild(row);
    }
    this.open({
      title: options.title,
      subtitle: options.subtitle,
      body: list,
      width: 'medium',
      initialFocus: initial || undefined,
      actions: [],
    });
  }

  clearHost(): void {
    clear(this.host);
    this.current = null;
  }
}
