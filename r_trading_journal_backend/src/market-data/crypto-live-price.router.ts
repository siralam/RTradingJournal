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
  /** Asset ids with no `CryptoProviderMapping` row for ANY registered live provider. */
  unmapped: string[];
  /** providerKeys whose batch call threw during this fetch (each also logged). */
  failedProviders: string[];
}

/**
 * Routes live crypto price lookups through `CryptoProviderMapping`
 * generically instead of naming one provider (ADR-62; completes the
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
 * provider has a mapping for it, the exact precondition `fetchPrices`
 * routes by, so the gate and the fetch path cannot drift.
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

  /** Whether SOME registered live provider has a mapping for this asset. */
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

    const prices: Record<string, LiveCryptoQuote> = {};
    const failedProviders: string[] = [];
    const unmapped = ids.filter((id) => !byAsset.has(id));
    let pending = ids.filter((id) => byAsset.has(id));

    for (const provider of this.providers) {
      if (pending.length === 0) break;
      const batch = pending.flatMap((id) => {
        const providerAssetId = byAsset.get(id)?.get(provider.providerKey);
        return providerAssetId ? [{ cryptoAssetId: id, providerAssetId }] : [];
      });
      if (batch.length === 0) continue;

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

    return { prices, unmapped, failedProviders };
  }
}
