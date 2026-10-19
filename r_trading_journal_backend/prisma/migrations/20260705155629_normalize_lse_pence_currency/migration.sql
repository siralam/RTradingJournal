-- GBp (pence sterling) is a quotation unit, not a currency: the app now
-- normalizes it to GBP at every provider/import ingress (see
-- src/market-data/pence-quote.ts) and never stores it. This data migration
-- fixes the rows written before that rule existed:
--
--  * the LSE Exchange seed row carried currency 'GBp' (the exchange seed is
--    create-only, so changing the seed constant alone would not touch an
--    already-seeded database);
--  * StockAsset rows created by the search write-through copied that 'GBp'
--    label as their reference currency.
--
-- No price values change: pence PRICES never entered the history tables
-- (London listings were unsupported by design — import rejected them and the
-- add-position dialog filtered the exchange out), verified against the dev DB
-- before this migration was written. 'GBX' is included for completeness; no
-- source ever produced it.

UPDATE "exchanges"
SET "currency" = 'GBP', "updatedAt" = NOW()
WHERE "currency" IN ('GBp', 'GBX');

UPDATE "stock_assets"
SET "currency" = 'GBP', "updatedAt" = NOW()
WHERE "currency" IN ('GBp', 'GBX');
