import { Logger } from '@nestjs/common';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  beginRequestSpans,
  formatSpans,
  type SpanStore,
} from './request-spans';

/**
 * Per-request duration logging, plus a `Server-Timing` response header OUTSIDE
 * production.
 *
 * Why Fastify hooks and not a Nest interceptor: an interceptor only wraps the
 * handler, so it misses time spent in guards (JWT verify), pipes (validation),
 * and response serialization — exactly the places a latency surprise can hide.
 *
 * Why our OWN timer instead of Fastify's `reply.elapsedTime`: `elapsedTime`
 * returns a literal `0` when the reply timer was never started, which would be
 * indistinguishable from a genuinely instant request (convention 14 — never
 * fabricate a number for an unknown). It is also unavailable on the aborted-
 * request path, which has no reply at all. One `onRequest` stamp serves every
 * exit path and can never be "not started".
 *
 * Log volume is deliberately one line per request: at this project's ~100k
 * total / ~100 concurrent target (CLAUDE.md rule 11) that is affordable, and a
 * sampled log cannot answer "why was THAT refresh slow". `REQUEST_TIMING=slow`
 * narrows it to slow requests only, and `off` disables it, without a code
 * change. Container-log retention is bounded in `docker-compose.yml`.
 */
const logger = new Logger('RequestTiming');

/** Threshold at/above which a request logs at `warn` instead of `log`. */
export const DEFAULT_SLOW_REQUEST_MS = 1_000;

/**
 * Upper sanity bound for the slow threshold. A value above this is almost
 * certainly a unit mix-up (seconds typed as ms) or a stray zero, and would
 * silently disable the SLOW signal — the same failure the lower bound guards
 * against, approached from the other side.
 */
const MAX_SLOW_REQUEST_MS = 60_000;

/**
 * How much to log. `all` (default) is one line per request — the setting that
 * actually answers a latency question. `slow` keeps only the at/above-threshold
 * lines, for when volume becomes a problem. `off` disables request logging
 * entirely. An operator can move between them with an env change + container
 * restart instead of a redeploy.
 */
export type RequestTimingMode = 'all' | 'slow' | 'off';

/**
 * Natural ways an operator might try to spell "off". Falling back to `all` on
 * an unrecognised value is right for an UNSET variable but inverts the intent
 * of a SET one: someone typing `none` wants less output and would otherwise
 * get the most. Recognising the synonyms removes that footgun; anything still
 * unrecognised warns and keeps the safe-for-observability default.
 */
const OFF_SYNONYMS = new Set(['off', 'none', 'no', 'false', '0', 'disabled']);

/** The mirror set, so a boolean flag can reject garbage instead of treating
 * "not off" as "on" — see {@link parseCollectSpans}. */
const ON_SYNONYMS = new Set(['on', 'all', 'yes', 'true', '1', 'enabled']);

export function parseRequestTimingMode(
  raw: string | undefined,
): RequestTimingMode {
  const value = (raw ?? '').trim().toLowerCase();
  if (value.length === 0 || value === 'all') return 'all';
  if (value === 'slow') return 'slow';
  if (OFF_SYNONYMS.has(value)) return 'off';
  logger.warn(`Ignoring invalid REQUEST_TIMING="${raw}" — using "all".`);
  return 'all';
}

/**
 * Parse `REQUEST_TIMING_SPANS`. Defaults to ON: the per-phase breakdown is the
 * whole reason the total is actionable, and a total with no breakdown sends the
 * operator back to guessing. The off switch exists because the spans ride on
 * AsyncLocalStorage, whose cost — small, but not zero, and paid on every
 * request — is the kind of thing worth being able to drop without a redeploy.
 */
export function parseCollectSpans(raw: string | undefined): boolean {
  const value = (raw ?? '').trim().toLowerCase();
  if (value.length === 0) return true;
  if (OFF_SYNONYMS.has(value)) return false;
  if (ON_SYNONYMS.has(value)) return true;
  // Warn like the sibling parsers do. Without this, `REQUEST_TIMING_SPANS=of`
  // (a typo for `off`) silently resolves to ON — the operator believes they
  // disabled the collector and it is still running.
  logger.warn(`Ignoring invalid REQUEST_TIMING_SPANS="${raw}" — using "on".`);
  return true;
}

/**
 * Parse `REQUEST_TIMING_SLOW_MS`. Anything not a finite number inside
 * `(0, MAX_SLOW_REQUEST_MS]` falls back to the default — a misconfigured env
 * var must not silently disable the slow-request signal (`0` would mark every
 * request slow, which is the same as marking none).
 */
export function parseSlowRequestMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim().length === 0) {
    return DEFAULT_SLOW_REQUEST_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_SLOW_REQUEST_MS) {
    logger.warn(
      `Ignoring out-of-range REQUEST_TIMING_SLOW_MS="${raw}" ` +
        `(expected 0 < ms <= ${MAX_SLOW_REQUEST_MS}) — using ${DEFAULT_SLOW_REQUEST_MS}ms.`,
    );
    return DEFAULT_SLOW_REQUEST_MS;
  }
  return parsed;
}

/**
 * The label a request is logged under. This is the ROUTE PATTERN
 * (`/positions/:id`), never `req.url` — two reasons, both load-bearing:
 *
 *  1. **No secrets in logs.** Raw URLs carry query strings, and some flows put
 *     tokens/emails there. A pattern has no user data in it at all.
 *  2. **Bounded cardinality.** `/positions/<uuid>` would produce one distinct
 *     log label per row; the pattern collapses them so the lines aggregate.
 *
 * Unmatched requests (404s) DO reach the hooks, and Fastify hands them a
 * `routeOptions` object whose `url` is `undefined` (verified against 5.6.2).
 * They are labelled `<unrouted>` rather than falling back to the raw URL,
 * which would reintroduce both problems above.
 */
export function routeLabel(request: FastifyRequest): string {
  return request.routeOptions.url ?? '<unrouted>';
}

/**
 * Start instant, stamped in `onRequest` (the first hook, and one that fires for
 * 404s and for requests the client later aborts). A Symbol keeps it off the
 * public request shape so nothing else can read or collide with it.
 */
const START_NS = Symbol('requestTimingStartNs');

/**
 * The request's span store, captured in `onRequest`.
 *
 * Stashed on the request rather than read from AsyncLocalStorage at log time
 * because `onResponse` and `onRequestAbort` run on a DIFFERENT async context
 * than the handler — Node's http server emits `finish`/`close` from the socket,
 * not from the continuation `enterWith` bound. Reading the ALS store there
 * returns `undefined`, so every breakdown would be silently empty; the
 * request object is the one thing both contexts share.
 */
const SPANS = Symbol('requestTimingSpans');

type TimedRequest = FastifyRequest & {
  [START_NS]?: bigint | null;
  [SPANS]?: SpanStore | null;
};

/** Elapsed ms since the `onRequest` stamp, or `null` if it is missing. */
function elapsedMs(request: FastifyRequest): number | null {
  const startNs = (request as TimedRequest)[START_NS];
  // `null` is the decorator's initial value — a request that somehow reached
  // an exit path without passing `onRequest`. Unknown, never a fabricated 0.
  if (startNs === undefined || startNs === null) return null;
  return Number(process.hrtime.bigint() - startNs) / 1e6;
}

/** `123.4ms` — or the gap marker, never a fabricated `0` (convention 14). */
function formatMs(durationMs: number | null): string {
  return durationMs === null ? 'unmeasured' : `${durationMs.toFixed(1)}ms`;
}

/**
 * Decide whether the `Server-Timing` header may be emitted, from `NODE_ENV`.
 *
 * **Fail-CLOSED by design.** The header is a noise-free, network-stripped read
 * of server handling time, which would hand an attacker a clean oracle against
 * the deliberately timing-padded auth paths (`auth.service.ts` `validateUser`,
 * ADR-34). So this allow-LISTS the known non-production environments rather
 * than testing `!== 'production'`: an unset `NODE_ENV` (a bare
 * `node dist/main.js`, a one-off `docker run` without the compose env block, a
 * future systemd/k8s unit) or a `Production` casing typo must resolve to OFF,
 * not silently arm the oracle on an internet-reachable port. See ADR-65.
 */
export function allowServerTimingHeader(nodeEnv: string | undefined): boolean {
  const value = (nodeEnv ?? '').trim().toLowerCase();
  return value === 'development' || value === 'test';
}

/**
 * Register the timing hooks on the underlying Fastify instance.
 *
 * @param emitServerTimingHeader Whether to send `Server-Timing` to the client.
 *   Callers should derive this from {@link allowServerTimingHeader}, never
 *   from an inline `!== 'production'` test — see that function for why.
 */
export function registerRequestTiming(
  instance: FastifyInstance,
  mode: RequestTimingMode,
  slowRequestMs: number,
  emitServerTimingHeader: boolean,
  collectSpans = true,
): void {
  if (mode === 'off' && !emitServerTimingHeader) return;

  // Pre-declare the slot on the request prototype. Assigning a brand-new
  // property per request would transition the object's hidden class on every
  // request — overhead added to the very path being measured, by the thing
  // measuring it. `decorateRequest` is Fastify's documented way to avoid that.
  instance.decorateRequest(START_NS as unknown as string, null);
  instance.decorateRequest(SPANS as unknown as string, null);

  instance.addHook(
    'onRequest',
    (request: FastifyRequest, _reply: FastifyReply, done: () => void) => {
      (request as TimedRequest)[START_NS] = process.hrtime.bigint();
      // Bind the phase-timing store for the rest of this request. Done in the
      // FIRST hook so guards and pipes are inside it too — a slow JWT verify
      // is a latency cause like any other.
      if (collectSpans) {
        (request as TimedRequest)[SPANS] = beginRequestSpans();
      }
      done();
    },
  );

  if (emitServerTimingHeader) {
    // `onSend` is the last hook that can still touch headers. Declared async
    // and returning the payload (rather than taking a `done` callback) because
    // the callback form's second argument is a payload REPLACEMENT — easy to
    // get subtly wrong, and there is nothing to replace here.
    instance.addHook(
      'onSend',

      async (
        request: FastifyRequest,
        reply: FastifyReply,
        payload: unknown,
      ) => {
        const durationMs = elapsedMs(request);
        // An unmeasured request gets NO header rather than a `0` that would
        // read as "instant" (convention 14).
        if (durationMs !== null) {
          // `total` is server-side handling only — it excludes the network
          // legs, so comparing it against the browser's own timing separates
          // "the API is slow" from "the connection is slow".
          reply.header('Server-Timing', `total;dur=${durationMs.toFixed(1)}`);
        }
        return payload;
      },
    );
  }

  if (mode === 'off') return;

  const write = (durationMs: number | null, line: string) => {
    // An unmeasured request cannot be compared against the threshold; treat it
    // as notable rather than silently filing it under "fast".
    const isSlow = durationMs === null || durationMs >= slowRequestMs;
    if (isSlow) logger.warn(`SLOW ${line}`);
    else if (mode === 'all') logger.log(line);
  };

  // ISO-8601 UTC with milliseconds. Nest's own log prefix is host-locale
  // formatted at ONE-SECOND resolution, which cannot order sub-second-spaced
  // requests or line up with Postgres / Caddy / browser timelines — the whole
  // point of this instrument.
  const stamp = () => new Date().toISOString();

  instance.addHook(
    'onResponse',
    (request: FastifyRequest, reply: FastifyReply, done: () => void) => {
      const durationMs = elapsedMs(request);
      write(
        durationMs,
        `${stamp()} ${request.method} ${routeLabel(request)} ${reply.statusCode} ${formatMs(durationMs)}` +
          formatSpans((request as TimedRequest)[SPANS] ?? undefined),
      );
      done();
    },
  );

  // `onResponse` does NOT fire when the client disconnects mid-request
  // (verified against Fastify 5.6.2: its response listeners subscribe to
  // `finish`/`error`, and an abort emits `close` without `finish`). Without
  // this hook the instrument would be blind to exactly the pathological case
  // it exists to catch — a request so slow the user gave up and hit F5 again.
  // Logged at `warn`: an abandoned request is notable regardless of status.
  //
  // In `slow` mode the threshold applies here too. A client that opens and
  // drops connections quickly (port scanner, browser preconnect, a flapping
  // health check) is noise, not a latency signal, and without the threshold it
  // would be unfilterable WARN volume whose only escape was `off` — which
  // would also discard the long aborts the operator wanted to keep.
  instance.addHook(
    'onRequestAbort',
    (request: FastifyRequest, done: () => void) => {
      const durationMs = elapsedMs(request);
      const notable =
        mode === 'all' || durationMs === null || durationMs >= slowRequestMs;
      if (notable) {
        // The breakdown matters MOST here: an aborted request is one the user
        // gave up on, and the phase it died in is the whole question.
        logger.warn(
          `ABORTED ${stamp()} ${request.method} ${routeLabel(request)} ${formatMs(durationMs)}` +
            formatSpans((request as TimedRequest)[SPANS] ?? undefined),
        );
      }
      done();
    },
  );
}
