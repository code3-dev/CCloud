export type Listener<T> = (value: T) => void;

/** Small synchronous emitter; no framework, no async scheduling surprises on TV. */
export class Emitter<T> {
  private listeners: Array<Listener<T>> = [];

  on(listener: Listener<T>): () => void {
    this.listeners.push(listener);
    return () => this.off(listener);
  }

  off(listener: Listener<T>): void {
    const index = this.listeners.indexOf(listener);
    if (index >= 0) this.listeners.splice(index, 1);
  }

  emit(value: T): void {
    for (const listener of this.listeners.slice()) {
      try {
        listener(value);
      } catch (error) {
        console.error('[emitter] listener failed', error);
      }
    }
  }

  clear(): void {
    this.listeners.length = 0;
  }
}

export class Deferred<T> {
  readonly promise: Promise<T>;
  resolve!: (value: T) => void;
  reject!: (reason?: unknown) => void;

  constructor() {
    this.promise = new Promise<T>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
  }
}

export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  delay: number
): ((...args: A) => void) & { cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const wrapped = (...args: A): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, delay);
  };
  wrapped.cancel = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return wrapped;
}
