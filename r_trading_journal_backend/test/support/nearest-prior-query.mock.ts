import { Sql } from '@prisma/client/runtime/library';
import { Decimal } from '../../src/common/decimal';
import { asDbDecimal } from './db-decimal';
import {
  buildNearestPriorResolver,
  isoDay,
} from '../../src/common/nearest-prior-resolver';

/**
 * Test-only stand-in for `PrismaService.$queryRaw` that answers
 * `HistoricalPriceCache`'s nearest-prior lookups from in-memory history rows.
 *
 * `HistoricalPriceCache` resolves nearest-prior in SQL (ADR-68), so specs that
 * reach it through a mocked Prisma can no longer say "given these history
 * rows" — a plain `mockResolvedValue` would have to hard-code the already-
 * resolved answer, which stops testing the resolution at all. This double
 * keeps the readable fixture shape by running the SAME pure resolver the SQL
 * implements (`buildNearestPriorResolver`).
 *
 * **What this double CANNOT catch, by construction:** it re-derives the answer
 * from a second implementation of the rule, so it cannot detect the SQL
 * drifting away from it (flipping `<=` to `<`, or the sort order). Only
 * `test/integration/historical-price-cache.int-spec.ts`, which runs the real
 * query against a real hypertable, can — verified: that drift leaves the whole
 * unit suite green. Never treat a green `npm test` as evidence that a SQL edit
 * is safe.
 *
 * Everything the double assumes about the query's SHAPE is asserted at call
 * time and fails with a named error, because the alternative is silently
 * feeding tests the wrong data.
 */
export interface StockHistoryRow {
  ticker: string;
  date: Date;
  close: Decimal;
  /** ADR-76 provenance. Defaults to settled — the overwhelmingly common case,
   * and the one every pre-existing fixture means. */
  isProvisional?: boolean;
}

export interface CryptoHistoryRow {
  cryptoAssetId: string;
  date: Date;
  priceUsd: Decimal;
}

export interface NearestPriorQueryRawControls {
  setStockRows(rows: StockHistoryRow[]): void;
  setCryptoRows(rows: CryptoHistoryRow[]): void;
  /**
   * Result for any raw query that is NOT a historical-close lookup (e.g. the
   * portfolio service's `FxRate` JOIN), since one Prisma mock serves both.
   * Until this is called, an unrecognised raw query THROWS rather than
   * returning `[]` — an unexpected query should be loud, not silently empty.
   */
  setFallback(rows: unknown[]): void;
  /**
   * `key|day` pairs the double should leave OUT of its result — the
   * impossible-shape response that must make the service fail loudly rather
   * than record a gap.
   */
  setOmittedPairs(pairs: string[]): void;
  /** Clear ALL configured state. Call from `beforeEach` on a shared double. */
  reset(): void;
}

export type NearestPriorQueryRawMock = jest.Mock & NearestPriorQueryRawControls;

export function createNearestPriorQueryRaw(init?: {
  stockRows?: StockHistoryRow[];
  cryptoRows?: CryptoHistoryRow[];
  fallback?: unknown[];
}): NearestPriorQueryRawMock {
  let resolveStock = stockResolver(init?.stockRows ?? []);
  let resolveStockProvisional = stockProvisionalResolver(init?.stockRows ?? []);
  let resolveCrypto = cryptoResolver(init?.cryptoRows ?? []);
  let fallback: unknown[] | undefined = init?.fallback;
  let omitted = new Set<string>();

  const fn = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = sqlTextOf(strings, values);
    const isStock = sql.includes('stock_price_history');
    const isCrypto = sql.includes('crypto_price_history');

    if (!isStock && !isCrypto) {
      if (fallback === undefined) {
        throw new Error(
          'nearest-prior double: an unrecognised raw query was issued and no ' +
            `fallback is configured. Query: ${sql.replace(/\s+/g, ' ').trim()}`,
        );
      }
      return Promise.resolve(fallback);
    }
    if (isStock && isCrypto) {
      throw new Error(
        'nearest-prior double: a raw query named BOTH history tables, so it ' +
          'cannot be routed. The query shape changed — update this double.',
      );
    }

    // The double needs the (keys, days) arrays. Find them by SHAPE rather than
    // by position: identifiers now travel as `Prisma.Sql` values, so the array
    // indexes shift whenever the query gains one. Requiring EXACTLY two string
    // arrays also catches a query that grows a third list parameter, which a
    // prefix-only check would wave through while the double ignored it.
    const stringArrays = values.filter(isStringArray);
    if (stringArrays.length !== 2) {
      throw new Error(
        `nearest-prior double: expected exactly 2 string-array interpolations ` +
          `(keys, days) but found ${stringArrays.length}. The query shape ` +
          'changed — update this double.',
      );
    }
    const [keys, days] = stringArrays;
    if (keys.length !== days.length) {
      throw new Error(
        'nearest-prior double: the key and day arrays have different lengths, ' +
          'so they cannot be the paired (keys, days) interpolations.',
      );
    }

    const resolve = isCrypto ? resolveCrypto : resolveStock;
    // Crypto has no provisional concept; the real query selects a literal
    // `false` for it (see resolveCloses).
    const resolveProvisional = isCrypto ? () => false : resolveStockProvisional;
    // One row per requested pair, matching the LATERAL join's contract.
    return Promise.resolve(
      keys
        .map((key, i) => ({ key, day: days[i] }))
        .filter((p) => !omitted.has(`${p.key}|${p.day}`))
        .map((p) => {
          const hit = resolve(p.key, p.day);
          return {
            ...p,
            close: hit,
            // Mirrors the real query: `null` when no row matched (never a
            // fabricated `false`), otherwise the row's own flag.
            isProvisional:
              hit === null ? null : resolveProvisional(p.key, p.day),
          };
        }),
    );
  });

  const controls: NearestPriorQueryRawControls = {
    setStockRows: (rows) => {
      resolveStock = stockResolver(rows);
      resolveStockProvisional = stockProvisionalResolver(rows);
    },
    setCryptoRows: (rows) => {
      resolveCrypto = cryptoResolver(rows);
    },
    setFallback: (rows) => {
      fallback = rows;
    },
    setOmittedPairs: (pairs) => {
      omitted = new Set(pairs);
    },
    reset: () => {
      resolveStock = stockResolver([]);
      resolveStockProvisional = stockProvisionalResolver([]);
      resolveCrypto = cryptoResolver([]);
      fallback = undefined;
      omitted = new Set();
    },
  };
  return Object.assign(fn, controls) as NearestPriorQueryRawMock;
}

/** The (key, day) pairs one recorded `$queryRaw` call asked for, in order. */
export function requestedPairs(call: unknown[]): Array<[string, string]> {
  const [keys, days] = call.slice(1).filter(isStringArray);
  return keys.map((k, i) => [k, days[i]] as [string, string]);
}

/** Whether one recorded `$queryRaw` call targeted a given history table. */
export function queriedTable(call: unknown[], table: string): boolean {
  return sqlTextOf(call[0] as TemplateStringsArray, call.slice(1)).includes(
    table,
  );
}

/**
 * The full SQL text of a tagged-template query, INCLUDING identifiers that
 * travel as `Prisma.Sql` values (`Prisma.raw`). Reading only the template
 * literal would miss a table name the moment the query parameterises it —
 * which is exactly the refactor this double has to survive.
 */
function sqlTextOf(strings: TemplateStringsArray, values: unknown[]): string {
  // `Sql` comes from the runtime library, not the `Prisma` namespace — that
  // namespace exports it as a TYPE only, so `instanceof Prisma.Sql` throws.
  const rawParts = values
    .filter((v): v is Sql => v instanceof Sql)
    .map((v) => v.strings.join(' '));
  return [...strings, ...rawParts].join(' ');
}

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

const stockResolver = (rows: StockHistoryRow[]) =>
  buildNearestPriorResolver(
    rows.map((r) => ({
      key: r.ticker,
      day: isoDay(r.date),
      value: asDbDecimal(r.close),
    })),
  );

/**
 * Nearest-prior resolution of the ADR-76 provenance flag, over the SAME rows so
 * it lands on the same bar the close came from. Encoded as 1/0 to reuse the one
 * resolver rather than fork it — carry-forward must pick the identical row, and
 * two independent implementations could drift apart on exactly the boundary
 * cases this double exists to exercise.
 */
const stockProvisionalResolver = (rows: StockHistoryRow[]) => {
  const resolve = buildNearestPriorResolver(
    rows.map((r) => ({
      key: r.ticker,
      day: isoDay(r.date),
      value: new Decimal(r.isProvisional ? 1 : 0),
    })),
  );
  return (key: string, day: string): boolean | null => {
    const hit = resolve(key, day);
    return hit === null ? null : !hit.isZero();
  };
};

const cryptoResolver = (rows: CryptoHistoryRow[]) =>
  buildNearestPriorResolver(
    rows.map((r) => ({
      key: r.cryptoAssetId,
      day: isoDay(r.date),
      value: asDbDecimal(r.priceUsd),
    })),
  );
