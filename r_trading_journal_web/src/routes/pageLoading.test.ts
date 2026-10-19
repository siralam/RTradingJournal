import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getShownLocation,
  PREFETCH_START_DELAY_MS,
  prefetch,
  prefetchWhenIdle,
  reportShownLocation,
  subscribeToShownLocation,
} from './pageLoading';
import { pageLoader } from './pageLoaders';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('shown location', () => {
  it('keeps the drawn page and tells listeners only on a change', () => {
    const listener = vi.fn();
    const stop = subscribeToShownLocation(listener);
    reportShownLocation('page-a');
    reportShownLocation('page-a');
    expect(getShownLocation()).toBe('page-a');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    reportShownLocation('page-b');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('prefetch', () => {
  it('starts the download and ignores a failure', async () => {
    const download = vi.fn(() => Promise.reject(new Error('offline')));
    prefetch(pageLoader(download));
    await flush();
    expect(download).toHaveBeenCalledTimes(1);
  });
});

/** Idle/timer steps the test runs by hand. */
function manualIdle(saveData = false) {
  const tasks: Array<{ kind: string; ms?: number; task: () => void }> = [];
  return {
    tasks,
    deps: {
      after: (ms: number, task: () => void) => {
        tasks.push({ kind: 'after', ms, task });
        return () => {};
      },
      whenIdle: (task: () => void) => {
        tasks.push({ kind: 'idle', task });
        return () => {};
      },
      saveData: () => saveData,
    },
    /** Run the oldest waiting step. */
    runNext: async () => {
      tasks.shift()!.task();
      await flush();
    },
  };
}

describe('prefetchWhenIdle', () => {
  afterEach(() => vi.restoreAllMocks());

  it('waits a moment, then downloads one file per idle time, in order', async () => {
    const order: string[] = [];
    const loaders = ['a', 'b'].map((name) =>
      pageLoader(async () => {
        order.push(name);
        return name;
      }),
    );
    const idle = manualIdle();
    prefetchWhenIdle(loaders, idle.deps);

    expect(idle.tasks).toEqual([
      expect.objectContaining({ kind: 'after', ms: PREFETCH_START_DELAY_MS }),
    ]);
    await idle.runNext(); // the start delay
    expect(order).toEqual([]);
    await idle.runNext(); // idle → a
    expect(order).toEqual(['a']);
    await idle.runNext(); // idle → b
    expect(order).toEqual(['a', 'b']);
    expect(idle.tasks).toEqual([]);
  });

  it('keeps going after a failed file', async () => {
    const second = vi.fn(async () => 'b');
    const loaders = [
      pageLoader(() => Promise.reject(new Error('offline'))),
      pageLoader(second),
    ];
    const idle = manualIdle();
    prefetchWhenIdle(loaders, idle.deps);
    await idle.runNext();
    await idle.runNext();
    await idle.runNext();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('downloads nothing when the visitor saves data', () => {
    const download = vi.fn(async () => 'a');
    const idle = manualIdle(true);
    prefetchWhenIdle([pageLoader(download)], idle.deps);
    expect(idle.tasks).toEqual([]);
    expect(download).not.toHaveBeenCalled();
  });

  it('stops after the file it is downloading, without starting the next', async () => {
    let finish!: (v: string) => void;
    const first = pageLoader(() => new Promise<string>((r) => (finish = r)));
    const second = vi.fn(async () => 'b');
    const idle = manualIdle();
    const stop = prefetchWhenIdle([first, pageLoader(second)], idle.deps);
    await idle.runNext(); // start delay
    await idle.runNext(); // first file starts
    stop();
    finish('a');
    await flush();
    expect(idle.tasks).toEqual([]);
    expect(second).not.toHaveBeenCalled();
  });

  it('reads Save-Data from the browser', () => {
    const connection = Object.getOwnPropertyDescriptor(navigator, 'connection');
    Object.defineProperty(navigator, 'connection', {
      value: { saveData: true },
      configurable: true,
    });
    const timers = vi.spyOn(window, 'setTimeout');
    try {
      prefetchWhenIdle([pageLoader(async () => 'a')]);
      expect(timers).not.toHaveBeenCalled();
    } finally {
      if (connection)
        Object.defineProperty(navigator, 'connection', connection);
      else delete (navigator as { connection?: unknown }).connection;
    }
  });

  it('stops when told to', async () => {
    const download = vi.fn(async () => 'a');
    const idle = manualIdle();
    const stop = prefetchWhenIdle([pageLoader(download)], idle.deps);
    await idle.runNext();
    stop();
    await idle.runNext();
    expect(download).not.toHaveBeenCalled();
  });
});
