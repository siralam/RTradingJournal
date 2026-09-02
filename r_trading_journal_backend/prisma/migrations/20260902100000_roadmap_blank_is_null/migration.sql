-- Roadmap: "absent" has exactly ONE representation (DECISIONS.md ADR-75).
--
-- The optional zh-TW columns and the optional time labels must be NULL when
-- there is no value, never the empty string. Otherwise "translated to
-- nothing" and "not translated" become two spellings of one state, and the
-- client's en-fallback, the admin list's missing-translation marker and the
-- API contract are each free to resolve a "" differently.
--
-- AdminRoadmapService normalises blank and whitespace-only input to NULL and
-- is the primary gate; this constraint is the backstop that makes forgetting
-- it fail loudly instead of quietly writing a state the contract says cannot
-- exist. Registered in prisma/partial-index-guard.sql — CHECK constraints are
-- invisible to Prisma's differ, so that guard is their only automated net.
--
-- btrim, not <> '': a lone space is "no value" typed by a human, and the
-- service already trims it away.

ALTER TABLE "roadmap_items"
  ADD CONSTRAINT "roadmap_items_blank_is_null_check" CHECK (
    btrim("timeLabelEn") <> ''
    AND btrim("timeLabelZhTw") <> ''
    AND btrim("titleZhTw") <> ''
    AND btrim("descriptionZhTw") <> ''
    AND btrim("titleEn") <> ''
    AND btrim("descriptionEn") <> ''
  );
