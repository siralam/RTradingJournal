-- Support / feedback intake (DECISIONS.md ADR-73).
--
-- The VARCHAR caps on `title` / `content` are a deliberate DB-level backstop
-- behind CreateSupportRequestDto's @MaxLength, which is the primary gate.
-- There is no per-user index: the user gets no submission history, so the only
-- read path is the admin triage list (newest first).

-- CreateEnum
CREATE TYPE "SupportRequestType" AS ENUM ('HELP', 'FEEDBACK');

-- CreateEnum
CREATE TYPE "SupportRequestCategory" AS ENUM ('BUG', 'DATA', 'ACCOUNT', 'FEATURE_REQUEST', 'OTHER');

-- CreateTable
CREATE TABLE "support_requests" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "SupportRequestType" NOT NULL,
    "category" "SupportRequestCategory" NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "content" VARCHAR(4000) NOT NULL,
    "attachmentKey" TEXT,
    "attachmentMimeType" TEXT,
    "attachmentBytes" INTEGER,
    "appVersion" VARCHAR(64),
    "userAgent" VARCHAR(512),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "support_requests_createdAt_idx" ON "support_requests"("createdAt" DESC);

-- AddForeignKey
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
