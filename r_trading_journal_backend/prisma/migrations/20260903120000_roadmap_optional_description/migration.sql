-- A roadmap entry may now carry a TITLE with no description, in either
-- language. The description was required only because the `en` variant's
-- shape was copied wholesale onto a field that never needed it; the client
-- has always rendered the three fields independently.
--
-- The blank-is-null CHECK (20260902100000) needs no change: `btrim(NULL) <> ''`
-- evaluates to NULL, and a CHECK constraint passes on NULL. So the rule it
-- encodes — "absent is null, never an empty string" — keeps holding for a
-- column that can now actually be absent.
ALTER TABLE "roadmap_items" ALTER COLUMN "descriptionEn" DROP NOT NULL;
