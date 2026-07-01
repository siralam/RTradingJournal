-- Add CNY (Chinese Yuan / Renminbi) as a supported currency: backfill balances.
--
-- Balance rows are eagerly created per supported currency at portfolio-creation
-- time (users.service / google-auth.service), and the balance write hooks do a
-- bare `update({ increment })` that ASSUMES the (portfolioId, currency) row
-- already exists (src/portfolio/write-hooks/balance-hooks.ts). Portfolios created
-- after this change get a CNY row automatically because 'CNY' is now in
-- SUPPORTED_CURRENCIES. EXISTING portfolios have no CNY row yet, so backfill one
-- zero-amount CNY Balance row for each — otherwise the first CNY cashflow /
-- transaction / FX conversion would fail with a record-not-found (P2025).
--
-- Idempotent: ON CONFLICT against the unique (portfolioId, currency) makes a
-- re-run a no-op. id uses gen_random_uuid() (Postgres 13+ core), which matches
-- the Balance model's @default(uuid()) v4 id shape.
INSERT INTO "Balance" (id, "portfolioId", currency, amount, "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, p.id, 'CNY', 0, NOW(), NOW()
FROM "Portfolio" p
ON CONFLICT ("portfolioId", currency) DO NOTHING;
