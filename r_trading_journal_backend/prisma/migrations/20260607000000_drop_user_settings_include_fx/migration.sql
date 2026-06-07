-- FX impact is always included in performance by construction: the dashboard
-- P&L metrics are NAV-identity (live NAV at latest FX − external capital at
-- date-FX), so FX revaluation/realisation is captured automatically and a
-- market-rate FX conversion is value-neutral. The `includeFXInPerformance`
-- flag was never read by any calculator — it was a dead toggle. Drop it.
-- (Methodology recorded in DECISIONS.md ADR-35.)
ALTER TABLE "UserSettings" DROP COLUMN "includeFXInPerformance";
