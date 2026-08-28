import {
  beginRequestSpans,
  currentSpans,
  formatSpans,
  recordSpan,
  timeSpan,
} from './request-spans';

describe('request-spans', () => {
  it('records nothing outside a request context (a cron must not pay for this)', async () => {
    expect(currentSpans()).toBeUndefined();
    const result = await timeSpan('db.trades', () => Promise.resolve(7));
    // Still runs the work — the instrument is never load-bearing.
    expect(result).toBe(7);
    expect(currentSpans()).toBeUndefined();
  });

  it('renders an empty store as "" — not a claim that no work happened', () => {
    // convention 14: an uninstrumented route has nothing to report, which is
    // different from reporting zero.
    expect(formatSpans({ totals: new Map(), open: new Map() })).toBe('');
    expect(formatSpans(undefined)).toBe('');
  });

  it('accumulates repeated phases and shows the count', async () => {
    // Each case runs inside its own Promise callback so `enterWith` binds a
    // store to THAT context and cannot leak into sibling tests.
    const out = await new Promise<string>((resolve) => {
      beginRequestSpans();
      recordSpan('db.trades', 4);
      recordSpan('db.trades', 6);
      recordSpan('prices.cache', 1.25);
      resolve(formatSpans(currentSpans()));
    });
    // Repeated phase carries xN so "one slow query" and "thirty quick ones"
    // stay distinguishable.
    expect(out).toContain('db.trades=10.0ms x2');
    expect(out).toContain('prices.cache=1.3ms');
    expect(out.startsWith(' | ')).toBe(true);
  });

  it('renders an unfinished phase as a marked lower bound, never a measurement', async () => {
    // The abort case: the line is written while the slowest phase is still
    // running. Without this it would show only the phases that finished — the
    // fast ones — and the request the user gave up on would be the least
    // explicable one in the log.
    const out = await new Promise<string>((resolve) => {
      const store = beginRequestSpans();
      void timeSpan('prices.wait', () => new Promise(() => {})); // never settles
      setTimeout(() => resolve(formatSpans(store)), 20);
    });
    expect(out).toMatch(/prices\.wait>=\d+\.\dms\(open\)/);
    // `>=` and `(open)` mark it as incomplete — convention 14.
    expect(out).toContain('(open)');
  });

  it('moves a phase out of "open" once it settles', async () => {
    const out = await new Promise<string>((resolve) => {
      const store = beginRequestSpans();
      void timeSpan(
        'db.trades',
        () => new Promise((r) => setTimeout(r, 5)),
      ).then(() => resolve(formatSpans(store)));
    });
    expect(out).not.toContain('(open)');
    expect(out).toMatch(/db\.trades=\d+\.\dms/);
  });

  it('records a phase that THREW, and re-throws untouched', async () => {
    await new Promise<void>((resolve) => {
      void (async () => {
        beginRequestSpans();
        const boom = new Error('provider down');
        await expect(
          timeSpan('fx.fetch', () => Promise.reject(boom)),
        ).rejects.toBe(boom);
        // The slowest requests are often the failing ones — recording only
        // successes would make them the least explicable.
        expect(currentSpans()?.totals.get('fx.fetch')?.count).toBe(1);
        resolve();
      })();
    });
  });

  it('keeps concurrent requests isolated', async () => {
    const run = (label: 'db.trades' | 'nav.snapshot', ms: number) =>
      new Promise<string>((resolve) => {
        void (async () => {
          beginRequestSpans();
          await timeSpan(label, () => new Promise((r) => setTimeout(r, ms)));
          resolve(formatSpans(currentSpans()));
        })();
      });

    const [a, b] = await Promise.all([
      run('db.trades', 20),
      run('nav.snapshot', 5),
    ]);
    // Each request sees ONLY its own phase — the whole correctness claim of
    // using AsyncLocalStorage instead of a module-level accumulator.
    expect(a).toContain('db.trades=');
    expect(a).not.toContain('nav.snapshot=');
    expect(b).toContain('nav.snapshot=');
    expect(b).not.toContain('db.trades=');
  });
});
