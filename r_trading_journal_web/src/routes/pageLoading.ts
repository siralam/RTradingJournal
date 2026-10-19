import type { PageLoader } from './pageLoaders';

/**
 * The location of the page on screen (its router `key`), reported by
 * `ShownLocation` once React has drawn it. While the router has moved on
 * but this has not (a clicked page's file is still downloading, and the old
 * page stays up meanwhile), the loading bar shows. `null` until the first
 * page is drawn.
 */
let shownKey: string | null = null;
const listeners = new Set<() => void>();

export function reportShownLocation(key: string): void {
  if (key === shownKey) return;
  shownKey = key;
  listeners.forEach((listener) => listener());
}

export function subscribeToShownLocation(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getShownLocation = () => shownKey;

/**
 * Download a page file in the background, before anyone needs it. A
 * failure is ignored: the page tries again when it is opened.
 */
export function prefetch(loader: PageLoader<unknown>): void {
  loader.load().catch(() => {});
}

/** The prefetch starts this long after the page is drawn, so it does not
 * compete with the page's own data requests on a slow connection. */
export const PREFETCH_START_DELAY_MS = 2_000;

interface IdleDeps {
  /** Run `task` after `ms`. Returns a cancel function. */
  after: (ms: number, task: () => void) => () => void;
  /** Run `task` when the browser is idle. Returns a cancel function. */
  whenIdle: (task: () => void) => () => void;
  /** Whether the visitor asked to save data (then nothing is prefetched). */
  saveData: () => boolean;
}

const browserIdle: IdleDeps = {
  after(ms, task) {
    const id = window.setTimeout(task, ms);
    return () => window.clearTimeout(id);
  },
  whenIdle(task) {
    // Safari has no requestIdleCallback: wait a moment instead.
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(task, { timeout: 5_000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(task, 1_000);
    return () => window.clearTimeout(id);
  },
  saveData() {
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    return connection?.saveData === true;
  },
};

/**
 * Download `loaders` one after another, each when the browser is idle
 * (starting `PREFETCH_START_DELAY_MS` after the call), so
 * a later click on those pages does not wait. Skipped entirely when the
 * visitor asked to save data (then a page downloads when it is opened,
 * with the current page kept on screen meanwhile). Returns a stop function.
 */
export function prefetchWhenIdle(
  loaders: readonly PageLoader<unknown>[],
  deps: IdleDeps = browserIdle,
): () => void {
  if (deps.saveData()) return () => {};
  let stopped = false;
  let cancel = () => {};
  const next = (index: number) => {
    if (stopped || index >= loaders.length) return;
    cancel = deps.whenIdle(() => {
      if (stopped) return;
      // One at a time: the next starts once this one is done (or failed).
      loaders[index]
        .load()
        .catch(() => {})
        .finally(() => next(index + 1));
    });
  };
  cancel = deps.after(PREFETCH_START_DELAY_MS, () => next(0));
  return () => {
    stopped = true;
    cancel();
  };
}
