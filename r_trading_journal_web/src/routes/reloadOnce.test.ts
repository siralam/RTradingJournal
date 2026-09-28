import { describe, expect, it, vi } from 'vitest';
import {
  RELOAD_GUARD_MS,
  reloadOnce,
  serverHasNewVersion,
  startedFiles,
} from './reloadOnce';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

function deps(parts: {
  now?: number;
  storage?: ReturnType<typeof memoryStorage>;
  newVersionOut?: boolean;
}) {
  const storage = parts.storage ?? memoryStorage();
  return {
    now: parts.now ?? 1_000_000,
    storage: () => storage,
    reload: vi.fn(),
    newVersionOut: () => Promise.resolve(parts.newVersionOut ?? true),
  };
}

describe('reloadOnce', () => {
  it('reloads when a new version is out, and remembers the time', async () => {
    const storage = memoryStorage();
    const d = deps({ storage });
    expect(await reloadOnce(d)).toBe(true);
    expect(d.reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem('rtj.pageFileReloadAt')).toBe('1000000');
  });

  it('does not reload when no new version is out (offline, server down)', async () => {
    const d = deps({ newVersionOut: false });
    expect(await reloadOnce(d)).toBe(false);
    expect(d.reload).not.toHaveBeenCalled();
  });

  it('does not reload again right after a reload (no loop)', async () => {
    const storage = memoryStorage({ 'rtj.pageFileReloadAt': '1000000' });
    const d = deps({ storage, now: 1_000_000 + RELOAD_GUARD_MS - 1 });
    expect(await reloadOnce(d)).toBe(false);
    expect(d.reload).not.toHaveBeenCalled();
  });

  it('reloads again once the guard time has passed', async () => {
    const storage = memoryStorage({ 'rtj.pageFileReloadAt': '1000000' });
    const d = deps({ storage, now: 1_000_000 + RELOAD_GUARD_MS });
    expect(await reloadOnce(d)).toBe(true);
  });

  it('does not reload when the time cannot be saved (blocked site data)', async () => {
    const reload = vi.fn();
    const newVersionOut = () => Promise.resolve(true);
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError');
    };
    expect(
      await reloadOnce({ now: 5, storage: blocked, reload, newVersionOut }),
    ).toBe(false);

    const readOnly = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    expect(
      await reloadOnce({
        now: 5,
        storage: () => readOnly,
        reload,
        newVersionOut,
      }),
    ).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('startedFiles', () => {
  it('lists the module scripts the page started', () => {
    const doc = new DOMParser().parseFromString(
      `<head><script type="application/json" id="x">{}</script>
       <script type="module" async src="/assets/start-A.js"></script>
       <script src="/theme-init.js"></script>
       <script type="module" src="/assets/index-B.js"></script></head>`,
      'text/html',
    );
    expect(startedFiles(doc)).toEqual([
      '/assets/start-A.js',
      '/assets/index-B.js',
    ]);
  });
});

describe('serverHasNewVersion', () => {
  const page = new DOMParser().parseFromString(
    `<script type="module" src="/assets/start-A.js"></script>
     <script type="module" src="/assets/index-B.js"></script>`,
    'text/html',
  );
  const serve = (html: string, ok = true) =>
    vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(html, { status: ok ? 200 : 503 })),
    );

  it('is true when the server starts other files (a new release)', async () => {
    const html =
      '<script src="/assets/start-A.js"></script><script src="/assets/index-C.js"></script>';
    expect(await serverHasNewVersion(page, serve(html))).toBe(true);
  });

  it('is false when the server starts the same files', async () => {
    const html =
      '<script src="/assets/start-A.js"></script><script src="/assets/index-B.js"></script>';
    expect(await serverHasNewVersion(page, serve(html))).toBe(false);
  });

  it('is false when the server cannot answer (offline or down)', async () => {
    const offline = vi.fn<typeof fetch>(() =>
      Promise.reject(new TypeError('Failed to fetch')),
    );
    expect(await serverHasNewVersion(page, offline)).toBe(false);
    expect(await serverHasNewVersion(page, serve('', false))).toBe(false);
  });

  it('asks the server, not the browser cache', async () => {
    const fetchPage = serve('');
    await serverHasNewVersion(page, fetchPage);
    expect(fetchPage).toHaveBeenCalledWith('/', {
      cache: 'no-store',
      signal: expect.any(AbortSignal),
    });
  });

  it('gives up (no reload) when the server does not answer in time', async () => {
    vi.useFakeTimers();
    try {
      const hanging = vi.fn<typeof fetch>(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      );
      const answer = serverHasNewVersion(page, hanging);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await answer).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
