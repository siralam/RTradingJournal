-- AlterTable
ALTER TABLE "Position" ADD COLUMN     "exchangeId" TEXT,
ADD COLUMN     "finnhubSymbolId" TEXT;

-- CreateTable
CREATE TABLE "exchanges" (
    "id" TEXT NOT NULL,
    "finnhubExchangeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exchanges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "exchanges_finnhubExchangeId_key" ON "exchanges"("finnhubExchangeId");

-- CreateIndex
CREATE INDEX "Position_exchangeId_idx" ON "Position"("exchangeId");

-- AddForeignKey
ALTER TABLE "Position" ADD CONSTRAINT "Position_exchangeId_fkey" FOREIGN KEY ("exchangeId") REFERENCES "exchanges"("id") ON DELETE SET NULL ON UPDATE CASCADE;
