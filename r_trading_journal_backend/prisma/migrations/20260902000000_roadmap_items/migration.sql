-- Product roadmap items (DECISIONS.md ADR-75).
--
-- Admin-authored site content, not user data: no `userId`, and the same rows
-- are served to every signed-in user.
--
-- Content is stored per language (en required, zh-TW optional) rather than in
-- a translation table: exactly two languages ship, and flat columns keep the
-- read a single row with no join. The VARCHAR caps are a DB-level backstop
-- behind the DTOs' @MaxLength, which is the primary gate.
--
-- `sortOrder` is deliberately NOT unique: a reorder rewrites the whole set and
-- a unique index would fight the intermediate states. Ties break on
-- `createdAt` in the query, so the rendered order is still deterministic.

-- CreateTable
CREATE TABLE "roadmap_items" (
    "id" TEXT NOT NULL,
    "timeLabelEn" VARCHAR(60),
    "timeLabelZhTw" VARCHAR(60),
    "titleEn" VARCHAR(120) NOT NULL,
    "titleZhTw" VARCHAR(120),
    "descriptionEn" VARCHAR(2000) NOT NULL,
    "descriptionZhTw" VARCHAR(2000),
    "sortOrder" INTEGER NOT NULL,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roadmap_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "roadmap_items_isPublished_sortOrder_idx" ON "roadmap_items"("isPublished", "sortOrder");
