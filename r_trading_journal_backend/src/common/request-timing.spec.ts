import Fastify, { type FastifyRequest } from 'fastify';
import { Logger } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import ownPkg from '../../package.json';
import platformPkg from '@nestjs/platform-fastify/package.json';
import {
  DEFAULT_SLOW_REQUEST_MS,
  allowServerTimingHeader,
  parseRequestTimingMode,
  parseSlowRequestMs,
  registerRequestTiming,
  routeLabel,
  parseCollectSpans,
} from './request-timing';
import { timeSpan } from './request-spans';

describe('parseSlowRequestMs', () => {
  it('defaults when unset or blank', () => {
    expect(parseSlowRequestMs(undefined)).toBe(DEFAULT_SLOW_REQUEST_MS);
    expect(parseSlowRequestMs('')).toBe(DEFAULT_SLOW_REQUEST_MS);
    expect(parseSlowRequestMs('   ')).toBe(DEFAULT_SLOW_REQUEST_MS);
  });

  it('parses a positive number inside the sane range', () => {
    expect(parseSlowRequestMs('250')).toBe(250);
    expect(parseSlowRequestMs('2500')).toBe(2500);
    expect(parseSlowRequestMs('1.5')).toBe(1.5);
    expect(parseSlowRequestMs('60000')).toBe(60000);
  });

  it('falls back on values that would disable the slow signal', () => {
    // 0 would mark EVERY request slow, which is the same as marking none.
    expect(parseSlowRequestMs('0')).toBe(DEFAULT_SLOW_REQUEST_MS);
    expect(parseSlowRequestMs('-1')).toBe(DEFAULT_SLOW_REQUEST_MS);
    expect(parseSlowRequestMs('abc')).toBe(DEFAULT_SLOW_REQUEST_MS);
    expect(parseSlowRequestMs('Infinity')).toBe(DEFAULT_SLOW_REQUEST_MS);
    // ...and the same failure from the other side: a seconds/ms mix-up would
    // silently mean "nothing is ever slow".
    expect(parseSlowRequestMs('60001')).toBe(DEFAULT_SLOW_REQUEST_MS);
    expect(parseSlowRequestMs('100000')).toBe(DEFAULT_SLOW_REQUEST_MS);
  });
});

describe('parseRequestTimingMode', () => {
  it('defaults to "all" when unset, blank, or invalid', () => {
    expect(parseRequestTimingMode(undefined)).toBe('all');
    expect(parseRequestTimingMode('')).toBe('all');
    expect(parseRequestTimingMode('nonsense')).toBe('all');
  });

  it('parses the modes case-insensitively', () => {
    expect(parseRequestTimingMode('all')).toBe('all');
    expect(parseRequestTimingMode('SLOW')).toBe('slow');
    expect(parseRequestTimingMode(' off ')).toBe('off');
  });

  it('honours the natural spellings of "off" rather than inverting intent', () => {
    // An operator typing one of these wants LESS output; falling back to the
    // default would hand them the MOST.
    for (const spelling of ['none', 'no', 'false', '0', 'disabled', 'NONE']) {
      expect(parseRequestTimingMode(spelling)).toBe('off');
    }
  });
});

describe('fastify version pin', () => {
  it('matches the version @nestjs/platform-fastify pins', () => {
    // This module's behaviour was verified empirically against a specific
    // Fastify (that `onResponse` does not fire on abort, that `routeOptions`
    // is present with `url === undefined` on a 404). `fastify` is declared in
    // devDependencies only so the spec can import it; the APP gets its copy
    // through @nestjs/platform-fastify. If those two drift, npm installs a
    // SECOND copy and this spec starts exercising hooks from a version
    // production does not run — silently invalidating the comments above.
    // Automate the invariant rather than trusting a comment to be re-read.
    expect(ownPkg.devDependencies.fastify).toBe(
      platformPkg.dependencies.fastify,
    );
    // Matching range STRINGS is a proxy; the invariant that actually matters
    // is "npm installed exactly one copy". A nested copy under
    // platform-fastify is what would make this spec exercise hooks from a
    // version production does not run, so assert its absence directly.
    expect(
      existsSync(
        join(
          dirname(require.resolve('@nestjs/platform-fastify/package.json')),
          'node_modules',
          'fastify',
        ),
      ),
    ).toBe(false);
  });
});

describe('allowServerTimingHeader', () => {
  it('allows only known non-production environments', () => {
    expect(allowServerTimingHeader('development')).toBe(true);
    expect(allowServerTimingHeader('test')).toBe(true);
    expect(allowServerTimingHeader('DEVELOPMENT')).toBe(true);
  });

  it('fails CLOSED on production, unset, or a mis-cased value', () => {
    // The header is a timing oracle against the padded auth paths. An
    // allow-list means a bare `node dist/main.js` (no NODE_ENV), a typo, or
    // any unforeseen environment resolves to OFF rather than silently arming
    // it on an internet-reachable port.
    expect(allowServerTimingHeader('production')).toBe(false);
    expect(allowServerTimingHeader('Production')).toBe(false);
    expect(allowServerTimingHeader(undefined)).toBe(false);
    expect(allowServerTimingHeader('')).toBe(false);
    expect(allowServerTimingHeader('preprod')).toBe(false);
  });
});

describe('routeLabel', () => {
  // Fastify always supplies a routeOptions object (verified against 5.6.2);
  // only `url` is undefined on an unmatched request.
  const asRequest = (url?: string): FastifyRequest =>
    ({ routeOptions: { url } }) as unknown as FastifyRequest;

  it('uses the route pattern, so ids never reach the log', () => {
    expect(routeLabel(asRequest('/positions/:id'))).toBe('/positions/:id');
  });

  it('labels unrouted requests instead of falling back to the raw URL', () => {
    // The raw URL can carry tokens/emails in the query string — never log it.
    expect(routeLabel(asRequest())).toBe('<unrouted>');
  });
});

describe('registerRequestTiming (against a real Fastify instance)', () => {
  const build = async (
    opts: {
      mode?: 'all' | 'slow' | 'off';
      slowMs?: number;
      header?: boolean;
      spans?: boolean;
    } = {},
  ) => {
    // `forceCloseConnections` so `app.close()` does not wait out undici's
    // keep-alive socket in the abort tests — that wait, not the handler, is
    // what makes them slow.
    const app = Fastify({ forceCloseConnections: true });
    registerRequestTiming(
      app,
      opts.mode ?? 'all',
      opts.slowMs ?? DEFAULT_SLOW_REQUEST_MS,
      opts.header ?? true,
      opts.spans ?? true,
    );
    app.get('/positions/:id', () => ({ ok: true }));
    app.get('/boom', () => {
      throw new Error('nope');
    });
    // Just long enough to still be in-flight when the client aborts. Kept
    // short because `app.close()` waits for it, and this runs in the hermetic
    // unit suite.
    app.get('/slow', async () => {
      await new Promise((r) => setTimeout(r, 400));
      return { ok: true };
    });
    await app.ready();
    return app;
  };

  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  // `Logger.log`'s signature is `(message: any, ...rest: any[])`, so the raw
  // `mock.calls` is `any[][]`. Narrow at the extraction site (project
  // convention) rather than at the declaration, which cannot be made to match.
  const linesOf = (spy: jest.SpyInstance): string[] =>
    (spy.mock.calls as [string][]).map((c) => c[0]);

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  it('sets Server-Timing and logs the route PATTERN, not the concrete id', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/positions/abc-123' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['server-timing']).toMatch(/^total;dur=\d+(\.\d+)?$/);

    expect(warnSpy).not.toHaveBeenCalled();
    const line = linesOf(logSpy)[0];
    expect(line).toContain('GET /positions/:id 200');
    expect(line).not.toContain('abc-123');
    // ISO-8601 UTC with milliseconds — Nest's own prefix is host-locale at
    // one-second resolution and cannot order sub-second-spaced requests.
    expect(line).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /);
    await app.close();
  });

  it('omits the Server-Timing header entirely when disabled (production)', async () => {
    const app = await build({ header: false });
    const res = await app.inject({ method: 'GET', url: '/positions/abc-123' });

    // The header is a network-noise-free timing oracle against the padded
    // auth paths — it must not be emitted at all, not merely un-exposed.
    expect(res.headers['server-timing']).toBeUndefined();
    // Logging still happens: production is where the numbers are needed.
    expect(linesOf(logSpy)[0]).toContain('GET /positions/:id 200');
    await app.close();
  });

  it('logs at warn once the duration reaches the slow threshold', async () => {
    // Threshold of 0.0001ms — any real request clears it.
    const app = await build({ slowMs: 0.0001 });
    await app.inject({ method: 'GET', url: '/positions/abc-123' });

    expect(logSpy).not.toHaveBeenCalled();
    const slow = linesOf(warnSpy)[0];
    expect(slow).toMatch(/^SLOW /);
    expect(slow).toContain('GET /positions/:id 200');
    await app.close();
  });

  it('still times failures and unmatched routes (the interesting cases)', async () => {
    const app = await build();
    const errRes = await app.inject({ method: 'GET', url: '/boom' });
    await app.inject({ method: 'GET', url: '/no-such-route?token=secret' });

    // The header must ride on error responses too, or the slowest requests
    // are exactly the ones the browser cannot show a server time for.
    expect(errRes.headers['server-timing']).toMatch(/^total;dur=/);

    const lines = linesOf(logSpy);
    expect(lines[0]).toContain('GET /boom 500');
    // A 404 has no route pattern; the raw URL (and its query string) must not
    // be logged as a fallback.
    expect(lines[1]).toContain('GET <unrouted> 404');
    expect(lines[1]).not.toContain('secret');
    await app.close();
  });

  it('mode "slow" drops the fast lines but keeps the slow ones', async () => {
    const app = await build({ mode: 'slow', slowMs: 60_000 });
    await app.inject({ method: 'GET', url: '/positions/abc-123' });
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    await app.close();

    const loud = await build({ mode: 'slow', slowMs: 0.0001 });
    await loud.inject({ method: 'GET', url: '/positions/abc-123' });
    expect(linesOf(warnSpy)[0]).toContain('SLOW');
    await loud.close();
  });

  it('mode "off" logs nothing but still serves the header', async () => {
    const app = await build({ mode: 'off' });
    const res = await app.inject({ method: 'GET', url: '/positions/abc-123' });

    expect(res.headers['server-timing']).toMatch(/^total;dur=/);
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    await app.close();
  });

  it('logs a client-aborted request, which onResponse never reports', async () => {
    // The whole point: a request so slow the user gave up and hit F5 again is
    // the pathological case, and Fastify's onResponse does NOT fire for it
    // (its listeners want `finish`; an abort emits `close`). Without the
    // onRequestAbort hook these vanish and the p99 looks better than it is.
    const app = await build();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('expected a TCP address');
    }

    const controller = new AbortController();
    const pending = fetch(`http://127.0.0.1:${address.port}/slow`, {
      signal: controller.signal,
    }).catch(() => undefined);
    setTimeout(() => controller.abort(), 40);
    await pending;
    // Give the server side a moment to observe the disconnect.
    await new Promise((r) => setTimeout(r, 200));

    const aborted = linesOf(warnSpy).filter((l) => l.startsWith('ABORTED'));
    expect(aborted).toHaveLength(1);
    expect(aborted[0]).toContain('GET /slow');
    // The INVARIANT, not just the new hook's output: exactly one line per
    // request lifecycle. If a future Fastify fired onResponse on abort too,
    // every abandoned request would double-log and the ADR's "onResponse
    // never does" claim — the entire reason this hook exists — would be
    // silently false while a presence-only assertion stayed green.
    const responded = [...linesOf(logSpy), ...linesOf(warnSpy)].filter(
      (l) => !l.startsWith('ABORTED') && l.includes('/slow'),
    );
    expect(responded).toHaveLength(0);
    // A real measured duration, never a fabricated 0 (convention 14).
    expect(aborted[0]).toMatch(/\d+\.\dms$/);
    expect(aborted[0]).not.toContain('unmeasured');

    await app.close();
  }, 10_000);

  it('mode "off" with the header disabled registers nothing at all', async () => {
    // The exact shape a production operator uses to kill the instrument. It is
    // the only path behind the early return, so it needs its own case.
    const app = await build({ mode: 'off', header: false });
    const res = await app.inject({ method: 'GET', url: '/positions/abc-123' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['server-timing']).toBeUndefined();
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    await app.close();
  });

  it('mode "slow" applies the threshold to aborts too', async () => {
    // A client that connects and drops immediately is noise, not latency.
    // Without this the only escape from that WARN volume would be `off`,
    // which would also discard the long aborts worth keeping.
    const app = await build({ mode: 'slow', slowMs: 60_000 });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('expected a TCP address');
    }

    const controller = new AbortController();
    const pending = fetch(`http://127.0.0.1:${address.port}/slow`, {
      signal: controller.signal,
    }).catch(() => undefined);
    setTimeout(() => controller.abort(), 40);
    await pending;
    await new Promise((r) => setTimeout(r, 200));

    expect(
      linesOf(warnSpy).filter((l) => l.startsWith('ABORTED')),
    ).toHaveLength(0);
    await app.close();
  }, 10_000);
});

describe('phase spans reach the log line (end-to-end, real Fastify)', () => {
  // The load-bearing assumption of request-spans.ts: `onResponse` runs on a
  // DIFFERENT async context than the handler, so the store is stashed on the
  // request object rather than read back out of AsyncLocalStorage at log time.
  // If that were wrong, every breakdown would silently be empty — the failure
  // would look like "this route does no work" rather than like a bug.
  const buildWithSpans = async (spans: boolean) => {
    const app = Fastify({ forceCloseConnections: true });
    registerRequestTiming(app, 'all', DEFAULT_SLOW_REQUEST_MS, false, spans);
    app.get('/spanned', async () => {
      await timeSpan('db.trades', () => new Promise((r) => setTimeout(r, 5)));
      return { ok: true };
    });
    await app.ready();
    return app;
  };

  it('includes the phase breakdown for a normal response', async () => {
    const lines: string[] = [];
    const spy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation((msg: unknown) => void lines.push(String(msg)));
    const app = await buildWithSpans(true);
    try {
      await app.inject({ method: 'GET', url: '/spanned' });
    } finally {
      await app.close();
      spy.mockRestore();
    }
    const line = lines.find((l) => l.includes('/spanned'));
    expect(line).toBeDefined();
    expect(line).toContain('db.trades=');
    expect(line).toMatch(/db\.trades=\d+\.\d+ms/);
  });

  it('omits the breakdown entirely when span collection is off', async () => {
    const lines: string[] = [];
    const spy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation((msg: unknown) => void lines.push(String(msg)));
    const app = await buildWithSpans(false);
    try {
      await app.inject({ method: 'GET', url: '/spanned' });
    } finally {
      await app.close();
      spy.mockRestore();
    }
    const line = lines.find((l) => l.includes('/spanned'));
    expect(line).toBeDefined();
    // No phases recorded → no ` | ` suffix at all, rather than an empty one.
    expect(line).not.toContain(' | ');
  });
});

describe('parseCollectSpans', () => {
  it('defaults ON when unset — the breakdown is what makes the total useful', () => {
    expect(parseCollectSpans(undefined)).toBe(true);
    expect(parseCollectSpans('')).toBe(true);
  });

  it('honours every off spelling the sibling parsers accept', () => {
    for (const v of ['off', 'none', 'no', 'false', '0', 'disabled', 'OFF']) {
      expect(parseCollectSpans(v)).toBe(false);
    }
  });

  it('warns on an unrecognised value instead of silently reading it as ON', () => {
    // `=of` is a typo for `off`. Treating "not off" as "on" would leave the
    // operator believing they disabled the collector while it still runs.
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      expect(parseCollectSpans('of')).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('REQUEST_TIMING_SPANS="of"'),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe('spans over a REAL socket (not app.inject)', () => {
  // `inject` dispatches in-process from the test\'s own async context, which is
  // the one transport where the enterWith/onResponse context split is least
  // likely to be exercised. A real listen + fetch goes through an actual
  // net.Socket + HTTPParser, which is what production uses.
  it('carries the breakdown through a real HTTP request', async () => {
    const lines: string[] = [];
    const spy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation((msg: unknown) => void lines.push(String(msg)));
    const app = Fastify({ forceCloseConnections: true });
    registerRequestTiming(app, 'all', DEFAULT_SLOW_REQUEST_MS, false, true);
    app.get('/real', async () => {
      await timeSpan('db.trades', () => new Promise((r) => setTimeout(r, 5)));
      return { ok: true };
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
    try {
      await fetch(`http://127.0.0.1:${port}/real`);
      // onResponse fires after the socket finishes; give it a tick.
      await new Promise((r) => setTimeout(r, 30));
    } finally {
      await app.close();
      spy.mockRestore();
    }
    const line = lines.find((l) => l.includes('/real'));
    expect(line).toBeDefined();
    expect(line).toMatch(/db\.trades=\d+\.\dms/);
  });
});
