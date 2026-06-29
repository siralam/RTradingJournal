-- CreateTable
CREATE TABLE "dividend_history" (
    "ticker" TEXT NOT NULL,
    "exDate" DATE NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "currency" TEXT NOT NULL,
    "source" TEXT NOT NULL,

    CONSTRAINT "dividend_history_pkey" PRIMARY KEY ("ticker","exDate")
);

-- CreateIndex
CREATE INDEX "dividend_history_ticker_idx" ON "dividend_history"("ticker");
