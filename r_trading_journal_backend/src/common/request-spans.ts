import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request PHASE timing ("spans"), the breakdown behind the single duration
 * that `request-timing.ts` logs.
 *
 * Why this exists: whole-request timing tells you a dashboard refresh took
 * 2.1s; it cannot tell you whether that was Postgres, a live-price poll, an FX
 * fetch, or a NAV recompute. Two log lines with only a total are consistent
 * with several mutually exclusive causes, so the operator is left guessing —
 * which is exactly the position this module removes.
 *
 * Why AsyncLocalStorage rather than passing a collector argument: the
 * interesting phases sit 3–5 call layers below the controller
 * (`PortfolioService.loadPortfolioState` → `MarketDataService.getBatchPrices` →
 * Redis / provider). Threading a timer through those signatures would put
 * instrumentation into the type of every intermediate method and force every
 * OTHER caller (crons, write hooks, tests) to supply one. ALS keeps the
 * instrumented code honest — `timeSpan` is a no-op outside a request, so a
 * background job calling the same service records nothing and costs nothing.
 *
 * Labels are a CODE-DEFINED, bounded set (see `SpanLabel`), never derived from
 * user input — same cardinality + no-secrets rule as the route label in
 * `request-timing.ts`.
 */

/**
 * The phases worth attributing. A closed union rather than free strings: these
 * become log-line keys an operator greps and compares across requests, so a
 * typo creating a second spelling of one phase (`prices` vs `price`) would
 * silently split a measurement in two.
 *
 * `*.join` variants are load-bearing, not decoration. FX and live-price fetches
 * are single-flighted, so a slow provider call is paid ONCE but WAITED ON by
 * every concurrent request. Without separating the two, a joiner looks
 * identical to an initiator and the logs suggest N slow calls where there was
 * one — the difference between "the provider is slow" and "we call the
 * provider too often".
 */
export type SpanLabel =
  // `market.wait` is the PARENT of the `prices.*` and `fx.*` phases: they run
  // as sibling branches of one `Promise.all`, so their durations OVERLAP and
  // do not add up. Reading them additively would invent work that never
  // happened (a 2.1s request logging `prices.poll=2000ms fx.fetch=1900ms`).
  // The parent is the honest wall-clock contribution; the children say which
  // branch dominated it.
  | 'market.wait'
  | 'db.portfolio' // portfolio + positions + balances (one Promise.all)
  | 'db.trades' // the full transaction replay load
  | 'prices.cache' // Redis MGET for live prices
  // Named for what it MEASURES, not for an outcome: the loop re-reads Redis
  // waiting on background primes — it never calls a provider itself.
  | 'prices.wait'
  | 'fx.lookup' // the Redis GET, whether it hits or misses
  | 'fx.fetch' // this request drove the FX provider call
  | 'fx.join' // this request WAITED on someone else's FX call
  | 'fx.stale' // last-known-good fallback from the FxRate table
  | 'nav.snapshot' // nav_snapshot read-through, whole call (parent of the next three)
  // Sub-phases of `nav.snapshot`, so a slow NAV read says WHY. `nav.recompute`
  // is the locked transaction that sweeps the missing tail — note `to` is
  // usually TODAY, so the first request of each UTC day necessarily recomputes;
  // `nav.read` is the plain row read-back that a warm call should be.
  | 'nav.recompute'
  | 'nav.read'
  | 'nav.preslice'
  // The control-value reads inside `nav.snapshot`. Production shows ~550ms
  // unaccounted between `nav.snapshot` and its recompute/read children on calls
  // that do NOT recompute, and these three are what is left.
  | 'nav.earliest'
  | 'nav.meta'
  | 'nav.baseCurrency'
  // `/positions/open`'s post-load work. `benchmark` resolves split-adjusted
  // total-return factors from historical closes (ADR-47).
  | 'benchmark'
  // Sub-phases of `benchmark`. It is the dominant cost of `/positions/open` in
  // production (~70% of the request) while being sub-millisecond locally, so
  // the split exists to say WHICH query differs — split/dividend history, the
  // batched historical closes, or the live benchmark quote.
  | 'bench.splits'
  | 'bench.dividends'
  | 'bench.closes'
  | 'bench.live'
  | 'assetNames'
  // `/portfolio/nav`'s post-load work: the flow/cashflow queries, and the two
  // iterative solvers, which are pure CPU on a 1-vCPU box.
  | 'db.flows'
  | 'calc.xirr'
  | 'calc.twrr';

interface SpanTotal {
  totalMs: number;
  count: number;
}

/**
 * Accumulator for one request.
 *
 * `totals` is insertion-ordered, so the log reads in the order the phases first
 * occurred rather than alphabetically. `open` holds phases that STARTED and
 * have not settled — see {@link formatSpans} for why an unfinished phase must
 * still appear in the line.
 */
export interface SpanStore {
  totals: Map<SpanLabel, SpanTotal>;
  open: Map<SpanLabel, bigint>;
}

const storage = new AsyncLocalStorage<SpanStore>();

/**
 * Bind a fresh span store to the current async context.
 *
 * `enterWith` rather than `run(fn)` because Fastify's hook runner calls
 * `done()` and then continues the request on its OWN continuation — wrapping
 * `done` in `run()` would end the context the moment the hook returned, and
 * every span recorded later in the request would land outside it and be
 * silently dropped. `enterWith` sets the store for the remainder of this
 * execution context, which for a Fastify request IS the request.
 */
/**
 * COST of `enterWith`: it mutates the CURRENT async resource rather than
 * scoping a callback, so the binding escapes forward into anything created
 * later in that context — including fire-and-forget work that outlives the
 * request (`void primeCacheIfMissing(...)`) and a promise cached for
 * single-flighting. Consequences, both latent today because no instrumented
 * function is reachable from those paths: a future `timeSpan` added inside one
 * would attribute time to a request that has already returned, and the store
 * stays reachable from a keep-alive connection until the next request on that
 * socket rebinds it. The store is a bounded ~10-entry Map, so the retention is
 * a fixed small cost per idle connection, not growth. Before instrumenting any
 * background path, give it its own context instead of inheriting this one.
 */
export function beginRequestSpans(): SpanStore {
  const store: SpanStore = { totals: new Map(), open: new Map() };
  storage.enterWith(store);
  return store;
}

/** The active request's store, or `undefined` outside a request. */
export function currentSpans(): SpanStore | undefined {
  return storage.getStore();
}

/** Record an already-measured duration against `label`. */
export function recordSpan(label: SpanLabel, durationMs: number): void {
  const store = storage.getStore();
  if (store === undefined) return;
  const existing = store.totals.get(label);
  if (existing === undefined) {
    store.totals.set(label, { totalMs: durationMs, count: 1 });
    return;
  }
  existing.totalMs += durationMs;
  existing.count += 1;
}

/**
 * Time `fn` and attribute it to `label`.
 *
 * The duration is recorded on BOTH success and failure — a phase that threw
 * after 3 seconds is the most interesting kind, and recording only successes
 * would make the slowest requests the least explicable. The error is
 * re-thrown untouched: this is an observer, never a handler.
 *
 * Outside a request context this is a thin pass-through: it still awaits `fn`,
 * but records nothing and does not read the clock.
 */
export async function timeSpan<T>(
  label: SpanLabel,
  fn: () => Promise<T>,
): Promise<T> {
  const store = storage.getStore();
  if (store === undefined) return fn();
  const startNs = process.hrtime.bigint();
  // Registered as OPEN before awaiting. A request the client abandons is logged
  // by `onRequestAbort` while its slowest phase is still running — that phase
  // has recorded nothing yet, so without this the abort line would show only
  // the phases that already finished, i.e. the fast ones. The most diagnostic
  // case would produce the least informative line.
  if (!store.open.has(label)) store.open.set(label, startNs);
  try {
    return await fn();
  } finally {
    store.open.delete(label);
    recordSpan(label, Number(process.hrtime.bigint() - startNs) / 1e6);
  }
}

/**
 * The synchronous twin of {@link timeSpan}, for CPU-bound work.
 *
 * A separate function rather than letting `timeSpan` accept a sync callback:
 * wrapping synchronous work in a promise would insert a microtask boundary
 * into the measured path, so the instrument would change the scheduling of the
 * very code it measures. Same `finally` semantics — a throw is still recorded,
 * and re-thrown untouched.
 */
export function timeSpanSync<T>(label: SpanLabel, fn: () => T): T {
  const store = storage.getStore();
  if (store === undefined) return fn();
  const startNs = process.hrtime.bigint();
  try {
    return fn();
  } finally {
    recordSpan(label, Number(process.hrtime.bigint() - startNs) / 1e6);
  }
}

/**
 * Render a store as ` db.portfolio=8.1ms prices.join=1980.4ms` — appended to
 * the request log line.
 *
 * A phase entered more than once carries its count (`db.other=12.0ms x3`), so
 * "one slow query" and "thirty quick ones" stay distinguishable; that is the
 * difference between a missing index and an N+1.
 *
 * An EMPTY store renders as the empty string rather than something like
 * `spans=none`: an uninstrumented route has no phases to report, which is not
 * the same claim as "this route did no work" (convention 14).
 */
export function formatSpans(store: SpanStore | undefined): string {
  if (store === undefined) return '';
  const parts: string[] = [];
  for (const [label, { totalMs, count }] of store.totals) {
    parts.push(
      count === 1
        ? `${label}=${totalMs.toFixed(1)}ms`
        : `${label}=${totalMs.toFixed(1)}ms x${count}`,
    );
  }
  // Still-running phases, marked `(open)` and with a `>=` duration: the request
  // is being logged before they finished, so the elapsed time is a LOWER BOUND,
  // not the phase's cost. Printing it bare would understate it and read as a
  // completed measurement (convention 14 — never present an unknown as though
  // it were known).
  const nowNs = process.hrtime.bigint();
  for (const [label, startNs] of store.open) {
    const elapsedMs = Number(nowNs - startNs) / 1e6;
    parts.push(`${label}>=${elapsedMs.toFixed(1)}ms(open)`);
  }
  if (parts.length === 0) return '';
  return ` | ${parts.join(' ')}`;
}
