import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  LIVE_CRYPTO_PRICE_PROVIDERS,
  LiveCryptoPriceProvider,
  LiveCryptoQuote,
} from './providers/live-crypto-price-provider.interface';

export interface LiveCryptoPriceResult {
  /** Quotes keyed by internal cryptoAssetId. An unpriceable asset is absent. */
  prices: Record<string, LiveCryptoQuote>;
  /** Asset ids no registered provider can address — neither a
   * `CryptoProviderMapping` row nor a symbol-derived id. */
  unmapped: string[];
  /** providerKeys whose batch call threw during this fetch (each also logged). */
  failedProviders: string[];
}

/**
 * Routes live crypto price lookups through `CryptoProviderMapping`
 * generically instead of naming one provider (completes the
 * ADR-23/24 "no single provider is load-bearing" decouple for the live
 * path — the historical backfill already routes generically).
 *
 * `providers` is the priority-ordered registry of live-price-capable
 * providers. Adding/swapping a live provider = implement
 * `LiveCryptoPriceProvider` and add it to this list; no caller changes.
 * An asset is only asked of provider N+1 when provider N did not price it
 * (no mapping there, the provider threw, or it omitted the quote).
 *
 * "Live-priceable" — the position-create gate and the import resolver's
 * `CRYPTO_ASSET_NOT_PRICEABLE` guard — is defined here too
 * (`isLivePriceable`): an asset is priceable iff SOME registered live
 * provider has a MAPPING for it. The gate is deliberately STRICTER than
 * `fetchPrices`, which additionally tries symbol-DERIVED provider ids
 * (`deriveProviderAssetId`, the backfill §3.4 mirror) as a best-effort
 * heal: a derived id is not verifiable at gate time without a live call
 * (Binance may simply not list the coin), so derivation may heal prices
 * but never admits a position. Drift is one-directional and safe — the
 * fetch can only price MORE than the gate admits, never less.
 */
@Injectable()
export class CryptoLivePriceRouter {
  private readonly logger = new Logger(CryptoLivePriceRouter.name);

  constructor(
    private readonly prisma: PrismaService,
    /** Priority order: earlier providers are tried first. */
    @Inject(LIVE_CRYPTO_PRICE_PROVIDERS)
    private readonly providers: LiveCryptoPriceProvider[],
  ) {}

  get providerKeys(): string[] {
    return this.providers.map((p) => p.providerKey);
  }

  /** Whether SOME registered live provider has a MAPPING for this asset.
   * Deliberately ignores symbol derivation — see the class docblock. Only
   * mappings of REGISTERED live providers count: a backfill-only mapping (e.g.
   * cryptocompare) must not open the create gate for an asset the live path
   * cannot price. */
  async isLivePriceable(cryptoAssetId: string): Promise<boolean> {
    const mapping = await this.prisma.cryptoProviderMapping.findFirst({
      where: { cryptoAssetId, provider: { in: this.providerKeys } },
      select: { id: true },
    });
    return mapping !== null;
  }

  /**
   * Fetch live quotes for the given internal asset ids, walking the provider
   * registry in priority order (one batch call per provider that still has
   * unpriced mapped assets). Never throws on a provider failure — a downed
   * provider is reported via `failedProviders` so callers keep their own
   * failure semantics (the prime path's cooldown). DB errors DO propagate:
   * they are caller-environment problems, not provider outages.
   */
  async fetchPrices(cryptoAssetIds: string[]): Promise<LiveCryptoPriceResult> {
    const ids = [...new Set(cryptoAssetIds)];
    if (ids.length === 0) {
      return { prices: {}, unmapped: [], failedProviders: [] };
    }

    const mappings = await this.prisma.cryptoProviderMapping.findMany({
      where: {
        provider: { in: this.providerKeys },
        cryptoAssetId: { in: ids },
      },
      select: { cryptoAssetId: true, provider: true, providerAssetId: true },
    });
    // assetId → (providerKey → providerAssetId)
    const byAsset = new Map<string, Map<string, string>>();
    for (const m of mappings) {
      const forAsset =
        byAsset.get(m.cryptoAssetId) ?? new Map<string, string>();
      forAsset.set(m.provider, m.providerAssetId);
      byAsset.set(m.cryptoAssetId, forAsset);
    }

    // Symbol-derived defaults (backfill §3.4 mirror), loaded LAZILY: the
    // canonical-symbol query runs only when a derive-capable provider
    // actually reaches its turn with assets it has no mapping for — on the
    // common path (the primary provider prices everything) it never runs.
    // One memoized query covers every id any derive-capable provider could
    // need this fetch.
    const deriveProviders = this.providers.filter(
      (p) => p.deriveProviderAssetId,
    );
    let symbolById: Map<string, string> | null = null;
    const loadSymbols = async (): Promise<Map<string, string>> => {
      if (symbolById !== null) return symbolById;
      symbolById = new Map<string, string>();
      const needSymbol = ids.filter((id) =>
        deriveProviders.some((p) => !byAsset.get(id)?.has(p.providerKey)),
      );
      if (needSymbol.length > 0) {
        const assets = await this.prisma.cryptoAsset.findMany({
          where: { id: { in: needSymbol } },
          select: { id: true, symbol: true },
        });
        for (const a of assets) symbolById.set(a.id, a.symbol);
      }
      return symbolById;
    };

    const prices: Record<string, LiveCryptoQuote> = {};
    const failedProviders: string[] = [];
    // Every id that ever entered some provider's batch. What never got
    // addressed by mapping OR derivation is reported `unmapped` at the end.
    const addressed = new Set<string>();
    let pending = [...ids];

    for (const provider of this.providers) {
      if (pending.length === 0) break;

      // Mapping row first (providerAssetId — the provider's own id, see the CryptoAsset comment in schema.prisma;
      // for Binance that IS the USDT pair; blank-guarded like the
      // backfiller's blankToNull), else the provider's derived id.
      const canDerive = provider.deriveProviderAssetId !== undefined;
      const symbols =
        canDerive &&
        pending.some((id) => !byAsset.get(id)?.has(provider.providerKey))
          ? await loadSymbols()
          : null;
      const batch = pending.flatMap((id) => {
        const mapped = byAsset.get(id)?.get(provider.providerKey)?.trim();
        const providerAssetId =
          mapped ||
          (symbols?.get(id)
            ? (provider.deriveProviderAssetId?.(symbols.get(id)!) ?? undefined)
            : undefined);
        return providerAssetId ? [{ cryptoAssetId: id, providerAssetId }] : [];
      });
      if (batch.length === 0) continue;
      for (const b of batch) addressed.add(b.cryptoAssetId);

      try {
        const quotes = await provider.getBatchPrices(batch);
        for (const { cryptoAssetId } of batch) {
          const quote = quotes[cryptoAssetId];
          if (quote != null) prices[cryptoAssetId] = quote;
        }
      } catch (error) {
        failedProviders.push(provider.providerKey);
        this.logger.warn(
          `Live crypto price fetch failed for provider ${provider.providerKey} (${batch.length} asset(s)): ${
            error instanceof Error ? error.message : error
          }`,
        );
      }

      pending = pending.filter((id) => prices[id] === undefined);
    }

    // NOTE: with a derive-capable provider registered, `unmapped` only names
    // assets nothing could even ADDRESS (no mapping, blank/missing symbol) —
    // an asset addressed via a derived pair the provider turned out not to
    // list is NOT here, it is simply absent from `prices`. The old "lacks a
    // mapping" warns therefore stay quiet for that case; the loud surface for
    // a persistently unpriceable HELD asset is the ADR-61 dashboard 503.
    const unmapped = ids.filter(
      (id) => !addressed.has(id) && prices[id] === undefined,
    );

    return { prices, unmapped, failedProviders };
  }
}
