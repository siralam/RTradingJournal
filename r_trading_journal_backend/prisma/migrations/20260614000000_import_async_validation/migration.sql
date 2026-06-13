-- Import redesign W2: move symbol resolution off the upload request into async
-- validation, plus a single-work-in-progress DB guard and a side table for the
-- raw uploaded CSV. See DECISIONS.md ADR-41 (amended) / IMPORT_DESIGN.md.

-- New lifecycle states. Appended to the enum (the new values are NOT used
-- elsewhere in this migration, so this stays transaction-safe on PG 12+).
ALTER TYPE "ImportSessionStatus" ADD VALUE 'VALIDATING';
ALTER TYPE "ImportSessionStatus" ADD VALUE 'VALIDATION_FAILED';

-- Counts are unknown until validation completes — null, never a fabricated 0
-- (convention 14).
ALTER TABLE "import_sessions" ALTER COLUMN "totalRows" DROP NOT NULL;
ALTER TABLE "import_sessions" ALTER COLUMN "errorCount" DROP NOT NULL;

-- Raw uploaded CSV, stored out of the hot session row so list/preview reads stay
-- lean. Cascade-deleted with its session.
CREATE TABLE "import_session_uploads" (
    "sessionId" TEXT NOT NULL,
    "csvText" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_session_uploads_pkey" PRIMARY KEY ("sessionId")
);

ALTER TABLE "import_session_uploads"
    ADD CONSTRAINT "import_session_uploads_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "import_sessions"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Single work-in-progress import per user: at most one non-final session.
-- Enforced in the DB so a two-tab upload race is rejected (unique violation →
-- 409), not duplicated. The predicate references only pre-existing enum labels,
-- so it is safe in the same transaction as the ADD VALUE statements above.
CREATE UNIQUE INDEX "import_sessions_one_active_per_user"
    ON "import_sessions"("userId")
    WHERE "status" NOT IN ('COMMITTED', 'DISCARDED');
