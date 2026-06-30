-- Rename the splits table to its true name. `corporate_actions` only ever held
-- SPLIT rows; the generic name + the always-SPLIT `type` discriminator + the
-- surrogate `id` + the `CorporateActionType` enum were dead generality. Dividends
-- live in their own `dividend_history` table (ADR-47). Final shape mirrors that
-- sibling: natural composite PK `(ticker, exDate)`, no `type`, no `id`.

-- Rename the table (constraints/indexes keep their old names until renamed below).
ALTER TABLE "corporate_actions" RENAME TO "stock_split_history";

-- Drop the old surrogate PK (a constraint) + the type-bearing unique (Prisma
-- created `@@unique` as a unique INDEX, not a constraint — hence DROP INDEX),
-- then the dead columns.
ALTER TABLE "stock_split_history" DROP CONSTRAINT "corporate_actions_pkey";
DROP INDEX "corporate_actions_ticker_exDate_type_key";
ALTER TABLE "stock_split_history" DROP COLUMN "type";
ALTER TABLE "stock_split_history" DROP COLUMN "id";

-- Natural composite primary key (parallel to dividend_history).
ALTER TABLE "stock_split_history" ADD CONSTRAINT "stock_split_history_pkey" PRIMARY KEY ("ticker", "exDate");

-- Rename the carried-over secondary index to match the new table name.
ALTER INDEX "corporate_actions_ticker_idx" RENAME TO "stock_split_history_ticker_idx";

-- The discriminator enum is now unreferenced.
DROP TYPE "CorporateActionType";
