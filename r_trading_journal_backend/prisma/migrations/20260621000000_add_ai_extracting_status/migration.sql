-- AlterEnum
-- Adds the AI_EXTRACTING status (an AI-import extraction turn in flight). Additive
-- only: appends the value to the end of the physical enum order, matching the
-- schema. Non-terminal, so the existing single-WIP partial unique index
-- (import_sessions_one_active_per_user WHERE status NOT IN ('COMMITTED','DISCARDED'))
-- covers it with NO index change (ADR-16 — this migration intentionally does NOT
-- touch that partial index).
ALTER TYPE "ImportSessionStatus" ADD VALUE 'AI_EXTRACTING';
