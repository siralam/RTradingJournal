-- Rename provider-coupled columns to provider-agnostic names. The data is the
-- canonical, exchange-qualified form (e.g. "AAPL", "2828.HK") and the same
-- string is sent to whichever provider currently covers it. Per-provider
-- translation, if ever needed, lives inside each provider class.

ALTER TABLE "Position" RENAME COLUMN "finnhubSymbolId" TO "canonicalSymbol";

ALTER TABLE "exchanges" RENAME COLUMN "finnhubExchangeId" TO "exchangeCode";

ALTER INDEX "exchanges_finnhubExchangeId_key" RENAME TO "exchanges_exchangeCode_key";
