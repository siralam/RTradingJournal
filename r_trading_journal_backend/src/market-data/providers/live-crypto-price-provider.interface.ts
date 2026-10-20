/**
 * A live USD quote for one crypto asset. `change24h` is the provider's
 * trailing-24h percent change; null when the provider omits it — never a
 * fabricated 0.
 */
export interface LiveCryptoQuote {
  price: number;
  change24h: number | null;
}

/**
 * Contract for any provider that can serve LIVE crypto prices in one batch
 * call. Assets are addressed by their `CryptoProviderMapping` translation:
 * `cryptoAssetId` is our neutral internal id (see the CryptoAsset comment in schema.prisma), `providerAssetId` is
 * this provider's own id for the asset (the mapping row's `providerAssetId`
 * for `provider === providerKey`).
 *
 * The returned record is keyed by `cryptoAssetId`. An asset the provider
 * could not price is simply absent — never fabricated. A wholesale failure
 * (network, 429, …) throws; the router treats a throw as "this provider is
 * down for this fetch" and falls through to the next mapped provider.
 */
export interface LiveCryptoPriceProvider {
  /** Matches `CryptoProviderMapping.provider` for this provider's rows. */
  readonly providerKey: string;
  getBatchPrices(
    coins: Array<{ cryptoAssetId: string; providerAssetId: string }>,
  ): Promise<Record<string, LiveCryptoQuote>>;
  /**
   * Optional symbol-derived default id, mirroring the historical backfiller's
   * mapping-override-else-derived pattern (`crypto-backfiller.resolveSymbols`,
   * design §3.4): when an asset has NO mapping row for this provider, the
   * router derives the provider id from the canonical `CryptoAsset.symbol`
   * (e.g. Binance: `BTC` → `BTCUSDT`). Only implement this where the derived
   * lookup is unambiguous on the provider's side — CoinGecko deliberately does
   * NOT (its symbol lookup re-opens the ADR-23 shared-symbol impostor
   * ambiguity). A derived id may name an instrument the provider does
   * not actually list; `getBatchPrices` must treat that as quote-absent, never
   * an error that fails the batch.
   */
  deriveProviderAssetId?: (symbol: string) => string | null;
}

/**
 * DI token for the priority-ordered live crypto provider registry consumed by
 * `CryptoLivePriceRouter`. Bound in `market-data.module.ts` — that factory is
 * THE place to add or reorder live crypto price providers.
 */
export const LIVE_CRYPTO_PRICE_PROVIDERS = 'LIVE_CRYPTO_PRICE_PROVIDERS';
