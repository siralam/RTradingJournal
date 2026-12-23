-- AlterTable
ALTER TABLE "broker_connections" ADD COLUMN "autoApproveEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "broker_sync_runs" ADD COLUMN "autoApprovedCount" INTEGER;
