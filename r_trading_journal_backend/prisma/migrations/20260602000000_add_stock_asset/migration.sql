-- Per-symbol stock instrument master. The "asset" a stock Position points to
-- (via canonicalSymbol) for its display name. Distinct from "exchanges" (the
-- venue): one exchange -> many stock_assets. `name` is nullable — NULL means the
-- name has not been fetched yet (the backfill pending marker), never "". Holds a
-- reference copy of the listing's exchange + currency; Position keeps its own
-- currency authoritative for the money pipeline. See DECISIONS.md ADR-27.
-- CreateTable
CREATE TABLE "stock_assets" (
    "id" TEXT NOT NULL,
    "canonicalSymbol" TEXT NOT NULL,
    "name" TEXT,
    "exchangeId" TEXT,
    "currency" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_assets_canonicalSymbol_key" ON "stock_assets"("canonicalSymbol");

-- CreateIndex
CREATE INDEX "stock_assets_exchangeId_idx" ON "stock_assets"("exchangeId");

-- AddForeignKey
ALTER TABLE "stock_assets" ADD CONSTRAINT "stock_assets_exchangeId_fkey" FOREIGN KEY ("exchangeId") REFERENCES "exchanges"("id") ON DELETE SET NULL ON UPDATE CASCADE;
