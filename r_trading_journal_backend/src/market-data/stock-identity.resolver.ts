import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeNumericTicker } from '../common/symbol';
import { MarketDataService } from './market-data.service';

export interface StockIdentityOptions {
  /** Epoch-ms deadline for provider lookup. When set, waits on the priority lane; otherwise uses the non-blocking live lane. */
  stockSearchDeadline?: number;
  /** Canonical exchange code hint (e.g. `T`, `HK`, `L`, `US`). */
  exchangeCodeHint?: string;
}

export type StockIdentity =
  | {
      kind: 'match';
      canonicalSymbol: string;
      exchangeId: string;
      exchangeName: string;
    }
  | { kind: 'currency_mismatch'; actualCurrency: string }
  | { kind: 'not_found' };

interface StockCandidate {
  canonicalSymbol: string;
  exchangeId: string;
  exchangeCode: string;
  exchangeName: string;
  currency: string;
}

/** Checks local `StockAsset` before calling the provider to avoid extra API calls. Matches on `Exchange.currency` so wrong-currency tickers (e.g. USD tagged HKD) are rejected. */
@Injectable()
export class StockIdentityResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly marketData: MarketDataService,
  ) {}

  async resolveStockIdentity(
    symbol: string,
    currency: string,
    opts: StockIdentityOptions = {},
  ): Promise<StockIdentity> {
    const normalizedSymbol = normalizeNumericTicker(
      symbol.trim().toUpperCase(),
    );
    const exchangeHint =
      opts.exchangeCodeHint?.trim().toUpperCase() || undefined;

    const localRows = await this.prisma.stockAsset.findMany({
      where: {
        OR: [
          { canonicalSymbol: normalizedSymbol },
          { canonicalSymbol: { startsWith: `${normalizedSymbol}.` } },
        ],
      },
      include: { exchange: true },
      orderBy: { canonicalSymbol: 'asc' },
    });
    const localCandidates: StockCandidate[] = localRows.flatMap((r) =>
      r.exchangeId && r.exchange
        ? [
            {
              canonicalSymbol: r.canonicalSymbol,
              exchangeId: r.exchangeId,
              exchangeCode: r.exchange.exchangeCode.toUpperCase(),
              exchangeName: r.exchange.name,
              currency: r.exchange.currency,
            },
          ]
        : [],
    );
    const localMatch = pickCurrencyMatch(
      localCandidates,
      normalizedSymbol,
      currency,
      exchangeHint,
    );
    if (localMatch) return { kind: 'match', ...identityOf(localMatch) };

    const searchQuery =
      exchangeHint && exchangeHint !== 'US' && !normalizedSymbol.includes('.')
        ? `${normalizedSymbol}.${exchangeHint}`
        : normalizedSymbol;
    const search = await this.marketData.searchStockSymbols(
      searchQuery,
      opts.stockSearchDeadline !== undefined
        ? {
            lane: 'priority',
            deadlineMs: Math.max(0, opts.stockSearchDeadline - Date.now()),
          }
        : { lane: 'live' },
    );
    const searchCandidates: StockCandidate[] = search.matches
      .filter((m) =>
        symbolIdentityMatches(
          m.canonicalSymbol,
          m.displaySymbol,
          normalizedSymbol,
        ),
      )
      .map((m) => ({
        canonicalSymbol: m.canonicalSymbol,
        exchangeId: m.exchange.id,
        exchangeCode: m.exchange.exchangeCode.toUpperCase(),
        exchangeName: m.exchange.name,
        currency: m.exchange.currency,
      }));
    const searchMatch = pickCurrencyMatch(
      searchCandidates,
      normalizedSymbol,
      currency,
      exchangeHint,
    );
    if (searchMatch) return { kind: 'match', ...identityOf(searchMatch) };

    const anyCandidate =
      pickPreferred(localCandidates, normalizedSymbol, exchangeHint) ??
      pickPreferred(searchCandidates, normalizedSymbol, exchangeHint);
    return anyCandidate
      ? { kind: 'currency_mismatch', actualCurrency: anyCandidate.currency }
      : { kind: 'not_found' };
  }
}

function identityOf(c: StockCandidate): {
  canonicalSymbol: string;
  exchangeId: string;
  exchangeName: string;
} {
  return {
    canonicalSymbol: c.canonicalSymbol,
    exchangeId: c.exchangeId,
    exchangeName: c.exchangeName,
  };
}

function baseSymbol(canonical: string): string {
  const dot = canonical.indexOf('.');
  return dot === -1 ? canonical : canonical.slice(0, dot);
}

function symbolIdentityMatches(
  canonicalSymbol: string,
  displaySymbol: string,
  input: string,
): boolean {
  const c = canonicalSymbol.toUpperCase();
  const d = displaySymbol.toUpperCase();
  return c === input || d === input || baseSymbol(c) === input;
}

function pickPreferred(
  candidates: StockCandidate[],
  symbol: string,
  exchangeHint?: string,
): StockCandidate | undefined {
  const pool =
    exchangeHint !== undefined
      ? candidates.filter((c) => c.exchangeCode === exchangeHint)
      : candidates;
  const effective = pool.length > 0 ? pool : candidates;
  return (
    effective.find((c) => c.canonicalSymbol.toUpperCase() === symbol) ??
    effective[0]
  );
}

function pickCurrencyMatch(
  candidates: StockCandidate[],
  symbol: string,
  currency: string,
  exchangeHint?: string,
): StockCandidate | undefined {
  const matches = candidates.filter((c) => c.currency === currency);
  return matches.length
    ? pickPreferred(matches, symbol, exchangeHint)
    : undefined;
}
