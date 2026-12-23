ALTER TYPE "BrokerProvider" ADD VALUE 'FUTU';
ALTER TABLE "broker_connections" ALTER COLUMN "flexQueryId" DROP NOT NULL;
ALTER TABLE "broker_connections" ADD COLUMN "providerConfig" JSONB;
