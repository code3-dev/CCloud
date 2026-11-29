import { h } from './dom';

export type ToastKind = 'info' | 'success' | 'error';

let host: HTMLElement | null = null;
let active: HTMLElement[] = [];

export function setToastHost(element: HTMLElement): void {
  host = element;
}

export function toast(message: string, kind: ToastKind = 'info', duration = 3200): void {
  if (!host) {
    console.info(`[toast] ${message}`);
    return;
  }
  while (active.length >= 3) {
    const oldest = active.shift();
    if (oldest && oldest.parentNode) oldest.parentNode.removeChild(oldest);
  }
  const node = h('div', { class: `toast toast-${kind}`, attrs: { role: 'status' } }, [
    h('span', { class: 'toast-dot' }),
    h('span', { text: message }),
  ]);
  host.appendChild(node);
  active.push(node);
  window.setTimeout(() => {
    node.classList.add('toast-out');
    window.setTimeout(() => {
      if (node.parentNode) node.parentNode.removeChild(node);
      active = active.filter((entry) => entry !== node);
    }, 260);
  }, duration);
}

export function clearToasts(): void {
  if (!host) return;
  while (host.firstChild) host.removeChild(host.firstChild);
  active = [];
}
