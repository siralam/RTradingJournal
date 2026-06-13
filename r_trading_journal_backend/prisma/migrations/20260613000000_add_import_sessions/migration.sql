-- CreateEnum
CREATE TYPE "ImportSource" AS ENUM ('CSV', 'AI');

-- CreateEnum
CREATE TYPE "ImportPositionMatching" AS ENUM ('MERGE', 'CREATE_NEW');

-- CreateEnum
CREATE TYPE "ImportSessionStatus" AS ENUM ('AWAITING_CONFIRMATION', 'COMMITTING', 'COMMITTED', 'FAILED', 'DISCARDED');

-- CreateTable
CREATE TABLE "import_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "source" "ImportSource" NOT NULL,
    "status" "ImportSessionStatus" NOT NULL DEFAULT 'AWAITING_CONFIRMATION',
    "timezone" TEXT NOT NULL,
    "positionMatching" "ImportPositionMatching" NOT NULL,
    "rows" JSONB NOT NULL,
    "symbols" JSONB NOT NULL,
    "totalRows" INTEGER NOT NULL,
    "errorCount" INTEGER NOT NULL,
    "committedCount" INTEGER,
    "failureReason" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "import_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "import_sessions_userId_createdAt_idx" ON "import_sessions"("userId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "import_sessions" ADD CONSTRAINT "import_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

