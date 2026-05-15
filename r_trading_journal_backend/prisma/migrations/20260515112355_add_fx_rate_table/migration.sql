-- CreateTable
CREATE TABLE "FxRate" (
    "base" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(30,15) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FxRate_pkey" PRIMARY KEY ("base","currency")
);

-- CreateIndex
CREATE INDEX "FxRate_base_idx" ON "FxRate"("base");
