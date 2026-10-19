-- Lowercase-email invariant (former TODO P1: legacy pre-Phase-8 signups
-- did not normalize email case, so a mixed-case `User.email` row is
-- unreachable by the lowercased login lookup).
--
-- 1) Backfill: lowercase any mixed-case rows. Verified a no-op on the dev
--    DB being promoted to production (0 rows, no LOWER(email) collisions);
--    if a restored snapshot ever DID contain two rows that collide after
--    lowercasing, the UNIQUE index on "email" makes this UPDATE fail loudly
--    instead of silently merging accounts.
UPDATE "User" SET "email" = LOWER("email") WHERE "email" <> LOWER("email");

-- 2) Enforce the invariant at the DB level: every ingress path already
--    normalizes (DTO @Transform + service-layer guards), so a mixed-case
--    write can only be a bug — fail it loudly rather than storing a row
--    that silently breaks that user's sign-in.
ALTER TABLE "User" ADD CONSTRAINT "User_email_lowercase_check" CHECK ("email" = LOWER("email"));
