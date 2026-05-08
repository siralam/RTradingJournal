-- Closed-position list (`GET /positions/closed`) supports three sortBy
-- targets: lastTransactionDate, realisedPnl, entryDate. The first two were
-- backed by partial indexes laid down in 20260503000000_portfolio_balance_redesign;
-- entryDate was missing, so that sort path fell back to a sequential scan.
-- Adding the missing partial index here.

CREATE INDEX "idx_position_closed_by_entry_date"
    ON "Position"("portfolioId", "entryDate" DESC)
 WHERE "currentQuantity" = 0;
