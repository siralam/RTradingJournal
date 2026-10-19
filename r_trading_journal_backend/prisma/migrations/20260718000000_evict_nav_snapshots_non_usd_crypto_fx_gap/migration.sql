-- One-time data cleanup, no schema change.
--
-- Evict persisted NAV snapshots for every portfolio holding a CRYPTO position
-- denominated in a non-USD currency. Before the accompanying code fix
-- (collectSweepHistoryKeys in nav-history.service.ts), the portfolio NAV sweep
-- loaded FX history for a position's currency only in the non-CRYPTO branch —
-- but crypto BUY/SELL/DIVIDEND emit CASH events in the position's currency, so
-- a currency needed only by a crypto position had no FX series loaded, its
-- cash balance resolved to null, and every affected day gapped. Those gap days
-- were durably memoized into nav_snapshot with the computedThrough watermark
-- advanced past them, and because the FX facts already exist in
-- fx_rate_history no ingestion event will ever evict them — the code fix alone
-- cannot heal already-persisted holes.
--
-- Deleting the snapshot rows AND the meta watermark returns each affected
-- portfolio to the supported "never computed" state; the next NAV read lazily
-- recomputes the full series with the FX series now loaded. Snapshots are pure
-- memoization of a deterministic sweep, so over-eviction is always safe.
--
-- Scope deliberately includes soft-deleted positions: a position soft-delete
-- already evicts from its earliest event day, so live-only would very likely
-- suffice — but the broad scope needs no such proof and costs only one lazy
-- recompute per affected portfolio.
--
-- The per-portfolio advisory lock (same key derivation as
-- acquirePortfolioSnapshotLock) serializes this against any concurrent
-- read-path recompute, so an in-flight sweep cannot re-persist stale rows
-- after our delete. In production the API is down during `migrate deploy`;
-- this guards the local-dev case where the API may still be running.

SELECT pg_advisory_xact_lock(hashtext(p."portfolioId")::bigint)
FROM (
  SELECT DISTINCT "portfolioId"
  FROM "Position"
  WHERE "assetType" = 'CRYPTO' AND "currency" <> 'USD'
) p;

DELETE FROM "nav_snapshot"
WHERE "portfolioId" IN (
  SELECT DISTINCT "portfolioId"
  FROM "Position"
  WHERE "assetType" = 'CRYPTO' AND "currency" <> 'USD'
);

DELETE FROM "nav_snapshot_meta"
WHERE "portfolioId" IN (
  SELECT DISTINCT "portfolioId"
  FROM "Position"
  WHERE "assetType" = 'CRYPTO' AND "currency" <> 'USD'
);
