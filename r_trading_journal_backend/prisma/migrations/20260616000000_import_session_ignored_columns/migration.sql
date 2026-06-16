-- AlterTable
-- Additive only. Generated via `prisma migrate diff --from-schema-datasource`
-- (live-DB → schema) so it carries NO drop of the Prisma-invisible partial
-- unique index `import_sessions_one_active_per_user` (ADR-16 caveat).
ALTER TABLE "import_sessions" ADD COLUMN     "ignoredColumns" TEXT[] DEFAULT ARRAY[]::TEXT[];
