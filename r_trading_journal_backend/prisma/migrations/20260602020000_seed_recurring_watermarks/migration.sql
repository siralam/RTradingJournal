-- One-time rollout seed for the recurring-entry scheduler (DECISIONS.md ADR-28).
--
-- Before this change there was no background scheduler: recurring cashflows /
-- FX conversions were only ever materialised at create time (with backfill) or
-- via the unused regenerate endpoint. Templates created WITHOUT backfill carry
-- `lastGeneratedDate = NULL`. The new hourly scheduler treats a NULL watermark
-- as "generate from startDate inclusive" so a future-dated template still
-- fires its first occurrence. For pre-existing PAST-dated templates that would
-- retroactively flood every missed occurrence on the first tick.
--
-- This migration seeds those legacy past-dated, not-yet-generated templates to
-- a "now" watermark so the scheduler is FUTURE-ONLY for them: only occurrences
-- after deploy are generated. Future-dated legacy templates (startDate > now)
-- are intentionally left NULL so their first occurrence still fires.
--
-- Runs exactly once (Prisma migration history), so it never races a freshly
-- created future-dated template. New templates set their own watermark at
-- create time, so no NULL past-dated row can appear after this point.

UPDATE "recurring_cashflows"
SET "lastGeneratedDate" = NOW()
WHERE "lastGeneratedDate" IS NULL
  AND "startDate" <= NOW()
  AND "deletedAt" IS NULL;

UPDATE "recurring_fx_conversions"
SET "lastGeneratedDate" = NOW()
WHERE "lastGeneratedDate" IS NULL
  AND "startDate" <= NOW()
  AND "deletedAt" IS NULL;
