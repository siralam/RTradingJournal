-- Broker sync tables (IBKR Flex Web Service).
--
-- Includes the raw-SQL partial unique index
-- `broker_sync_runs_one_running_per_connection` (registered in
-- prisma/partial-index-guard.sql; DECISIONS.md ADR-16).

-- CreateEnum
CREATE TYPE "BrokerProvider" AS ENUM ('IBKR');

-- CreateEnum
CREATE TYPE "BrokerConnectionStatus" AS ENUM ('OK', 'TOKEN_EXPIRED', 'ERROR');

-- CreateEnum
CREATE TYPE "BrokerSyncTrigger" AS ENUM ('SCHEDULED', 'MANUAL', 'BULK_PERIOD');

-- CreateEnum
CREATE TYPE "BrokerSyncRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "BrokerPendingRecordKind" AS ENUM ('TRADE', 'DIVIDEND', 'CASHFLOW', 'FX_CONVERSION');

-- CreateEnum
CREATE TYPE "BrokerPendingItemStatus" AS ENUM ('PENDING', 'APPROVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "BrokerTargetMode" AS ENUM ('CREATE_NEW', 'EXISTING_POSITION');

-- CreateTable
CREATE TABLE "broker_connections" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "provider" "BrokerProvider" NOT NULL,
    "encryptedToken" TEXT NOT NULL,
    "tokenLast4" VARCHAR(8) NOT NULL,
    "flexQueryId" VARCHAR(64) NOT NULL,
    "reportTimezone" TEXT NOT NULL DEFAULT 'America/New_York',
    "autoSyncEnabled" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncedAt" TIMESTAMP(3),
    "lastSyncCursorDate" DATE,
    "lastSyncStatus" "BrokerConnectionStatus" NOT NULL DEFAULT 'OK',
    "lastSyncErrorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "broker_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broker_sync_runs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "trigger" "BrokerSyncTrigger" NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "status" "BrokerSyncRunStatus" NOT NULL,
    "stagedCount" INTEGER,
    "duplicateCount" INTEGER,
    "unsupportedCount" INTEGER,
    "unsupportedBreakdown" JSONB,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "broker_sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broker_pending_items" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "syncRunId" TEXT,
    "externalId" VARCHAR(160) NOT NULL,
    "recordKind" "BrokerPendingRecordKind" NOT NULL,
    "status" "BrokerPendingItemStatus" NOT NULL DEFAULT 'PENDING',
    "rawPayload" JSONB NOT NULL,
    "draftPayload" JSONB NOT NULL,
    "targetMode" "BrokerTargetMode",
    "targetPositionId" TEXT,
    "newPositionGroupKey" TEXT,
    "validationErrors" JSONB NOT NULL,
    "committedEntityType" TEXT,
    "committedEntityId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "broker_pending_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "broker_connections_userId_idx" ON "broker_connections"("userId");

-- CreateIndex
CREATE INDEX "broker_connections_autoSyncEnabled_lastSyncStatus_idx" ON "broker_connections"("autoSyncEnabled", "lastSyncStatus");

-- CreateIndex
CREATE UNIQUE INDEX "broker_connections_portfolioId_provider_key" ON "broker_connections"("portfolioId", "provider");

-- CreateIndex
CREATE INDEX "broker_sync_runs_connectionId_createdAt_idx" ON "broker_sync_runs"("connectionId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "broker_sync_runs_one_running_per_connection"
    ON "broker_sync_runs"("connectionId")
    WHERE "status" = 'RUNNING';

-- CreateIndex
CREATE INDEX "broker_pending_items_userId_status_createdAt_idx" ON "broker_pending_items"("userId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "broker_pending_items_connectionId_status_idx" ON "broker_pending_items"("connectionId", "status");

-- CreateIndex
CREATE INDEX "broker_pending_items_syncRunId_idx" ON "broker_pending_items"("syncRunId");

-- CreateIndex
CREATE UNIQUE INDEX "broker_pending_items_connectionId_externalId_key" ON "broker_pending_items"("connectionId", "externalId");

-- AddForeignKey
ALTER TABLE "broker_connections" ADD CONSTRAINT "broker_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_connections" ADD CONSTRAINT "broker_connections_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_sync_runs" ADD CONSTRAINT "broker_sync_runs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_sync_runs" ADD CONSTRAINT "broker_sync_runs_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "broker_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_pending_items" ADD CONSTRAINT "broker_pending_items_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_pending_items" ADD CONSTRAINT "broker_pending_items_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_pending_items" ADD CONSTRAINT "broker_pending_items_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "broker_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_pending_items" ADD CONSTRAINT "broker_pending_items_syncRunId_fkey" FOREIGN KEY ("syncRunId") REFERENCES "broker_sync_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
