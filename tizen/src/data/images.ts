/**
 * Lazy image loader with a hard concurrency cap.
 *
 * Tizen TVs stall when a poster grid fires 60 parallel image requests. IntersectionObserver
 * queues only visible cards (plus a small margin) and at most four requests run at once. Failed
 * images are retried once, then left to the gradient placeholder underneath.
 */
const MAX_CONCURRENT = 4;
const RETRY_DELAY = 1200;
const LOAD_TIMEOUT = 25_000;

interface Pending {
  img: HTMLImageElement;
  url: string;
  attempt: number;
}

const queue: Pending[] = [];
let active = 0;
const observed = new WeakSet<Element>();
let observer: IntersectionObserver | null = null;
let observerFailed = false;

function ensureObserver(): IntersectionObserver | null {
  if (observerFailed) return null;
  if (observer) return observer;
  if (typeof IntersectionObserver !== 'function') {
    observerFailed = true;
    return null;
  }
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target as HTMLImageElement;
        observer?.unobserve(img);
        enqueue(img);
      }
    },
    { root: null, rootMargin: '450px 250px', threshold: 0.01 }
  );
  return observer;
}

function enqueue(img: HTMLImageElement): void {
  const url = img.getAttribute('data-src');
  if (!url) return;
  queue.push({ img, url, attempt: 0 });
  pump();
}

function pump(): void {
  while (active < MAX_CONCURRENT && queue.length) {
    const next = queue.shift();
    if (next) start(next);
  }
}

function start(pending: Pending): void {
  const { img, url } = pending;
  active += 1;
  let settled = false;
  let timer = 0;

  const finish = (ok: boolean): void => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    active -= 1;
    if (ok) {
      img.classList.add('is-loaded');
      img.removeAttribute('data-src');
    } else if (pending.attempt === 0) {
      window.setTimeout(() => {
        pending.attempt = 1;
        queue.unshift(pending);
        pump();
      }, RETRY_DELAY);
    } else {
      img.classList.add('is-error');
      img.removeAttribute('data-src');
    }
    pump();
  };

  img.addEventListener('load', () => finish(true), { once: true });
  img.addEventListener(
    'error',
    () => {
      if (settled) return;
      img.removeAttribute('src');
      finish(false);
    },
    { once: true }
  );
  timer = window.setTimeout(() => {
    try {
      img.removeAttribute('src');
    } catch (error) {
      /* ignore */
    }
    finish(false);
  }, LOAD_TIMEOUT);

  try {
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = url;
  } catch (error) {
    finish(false);
  }
}

/** Call after rendering. Safe to call repeatedly; already-observed nodes are skipped. */
export function observeImages(root: ParentNode = document): void {
  const images = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-src]'));
  const io = ensureObserver();
  for (const img of images) {
    if (observed.has(img)) continue;
    observed.add(img);
    if (io) {
      io.observe(img);
    } else {
      enqueue(img);
    }
  }
}

/** Load a single image immediately (hero, detail poster) without waiting for intersection. */
export function loadNow(img: HTMLImageElement): void {
  if (observed.has(img)) return;
  observed.add(img);
  enqueue(img);
}
