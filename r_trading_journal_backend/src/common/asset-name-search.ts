import { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

/**
 * Shared, bounded resolution of a list-search term against the asset-name
 * masters (StockAsset / CryptoAsset), used by the two list endpoints whose
 * `search=` also matches the asset NAME (e.g. "Apple" → AAPL):
 * `PortfolioService.getClosedPositions` and `TransactionsService.findAll`.
 * Both fold the returned keys/ids into their Position WHERE clauses; keeping
 * the resolution (and its cap) in one place is what keeps the two endpoints'
 * name-search semantics identical.
 *
 * Why bounded: the masters are GLOBAL enumerated listings (~10-30k rows and
 * growing per venue — ADR-49/50), and this lookup runs on every keystroke-
 * driven list request. Unbounded, a 1-2 character term matches thousands of
 * names and the hit-list is folded into the hot list queries as IN clauses —
 * twice per request (count + findMany), and twice more on the raw-SQL
 * realisedPnl sort path — i.e. 10-20k bind parameters per request. The cap
 * bounds that fan-out (the scan itself is a non-goal: StockAsset.name is
 * served by the idx_stock_asset_name_trgm GIN index, and CryptoAsset.name's
 * seq scan over the bounded master is the pre-existing, accepted cost).
 * Mirrors STOCK_SEARCH_DB_FALLBACK_LIMIT (market-data.service.ts), the
 * established capped-with-logged-truncation pattern.
 *
 * Why no minimum term length: legitimate asset names are as short as 2 chars
 * ("3M", "HP"), and the cap alone already bounds both the scan and the bind
 * params, so a length gate would add a semantic cliff for no real protection.
 *
 * At the cap the match degrades visibly, never silently: further name matches
 * MAY exist beyond the LIMIT rows (we don't over-fetch to tell exactly), so a
 * warn is logged; the deterministic orderBy keeps the truncated set stable
 * across requests, so separate page-1/page-2 requests of the same search
 * resolve the same symbol set. A position missed by a truncated name match is
 * still findable via the ticker/remarks search clauses the callers keep.
 */
export const ASSET_NAME_SEARCH_LIMIT = 200;

/** Structural slice so `common/` needs no dependency on PrismaService. */
export type AssetNameSearchClient = Pick<
  PrismaClient,
  'stockAsset' | 'cryptoAsset'
>;

export interface AssetNameMatches {
  /** StockAsset canonical symbols whose name matched. */
  stockSymbols: string[];
  /** CryptoAsset ids whose name matched. */
  cryptoIds: string[];
  /**
   * canonicalSymbol → name for the stock hits (and id → name for the crypto
   * hits below). The closed-positions caller seeds its request-scoped
   * asset-name cache from these so page rows that matched by name are not
   * re-queried; the transactions caller ignores them.
   */
  stockNames: Map<string, string | null>;
  cryptoNames: Map<string, string | null>;
}

const logger = new Logger('AssetNameSearch');

export async function resolveAssetNameMatches(
  client: AssetNameSearchClient,
  term: string,
): Promise<AssetNameMatches> {
  const [stockHits, cryptoHits] = await Promise.all([
    client.stockAsset.findMany({
      where: { name: { contains: term, mode: 'insensitive' } },
      select: { canonicalSymbol: true, name: true },
      orderBy: { canonicalSymbol: 'asc' },
      take: ASSET_NAME_SEARCH_LIMIT,
    }),
    client.cryptoAsset.findMany({
      where: { name: { contains: term, mode: 'insensitive' } },
      select: { id: true, name: true },
      orderBy: { symbol: 'asc' },
      take: ASSET_NAME_SEARCH_LIMIT,
    }),
  ]);

  // JSON.stringify neutralises control characters in the user-supplied term
  // (log-forging hygiene) while keeping the logged value readable.
  if (stockHits.length === ASSET_NAME_SEARCH_LIMIT) {
    logger.warn(
      `Stock name search for ${JSON.stringify(term)} reached the ${ASSET_NAME_SEARCH_LIMIT}-row cap; name matches beyond it are dropped`,
    );
  }
  if (cryptoHits.length === ASSET_NAME_SEARCH_LIMIT) {
    logger.warn(
      `Crypto name search for ${JSON.stringify(term)} reached the ${ASSET_NAME_SEARCH_LIMIT}-row cap; name matches beyond it are dropped`,
    );
  }

  const stockNames = new Map<string, string | null>();
  for (const s of stockHits) stockNames.set(s.canonicalSymbol, s.name);
  const cryptoNames = new Map<string, string | null>();
  for (const c of cryptoHits) cryptoNames.set(c.id, c.name);

  return {
    stockSymbols: stockHits.map((s) => s.canonicalSymbol),
    cryptoIds: cryptoHits.map((c) => c.id),
    stockNames,
    cryptoNames,
  };
}
