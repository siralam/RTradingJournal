-- Record WHY a support request has no screenshot (DECISIONS.md ADR-74).
--
-- The three attachment* columns are null both when the user attached nothing
-- and when they attached something that could not be stored. The submitter is
-- told the difference, so the person triaging the request has to be able to
-- see it too — otherwise a report saying "see the attached screenshot" looks
-- like a user mistake rather than a storage failure.
--
-- Existing rows default to NONE, which is accurate: they predate uploads.

-- CreateEnum
CREATE TYPE "SupportAttachmentOutcome" AS ENUM ('NONE', 'STORED', 'FAILED');

-- AlterTable
ALTER TABLE "support_requests" ADD COLUMN     "attachment" "SupportAttachmentOutcome" NOT NULL DEFAULT 'NONE';
