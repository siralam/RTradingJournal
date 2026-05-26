-- At-most-one-active-code-per-email invariant, enforced at the DB level.
-- Prisma's schema language doesn't natively model partial unique indexes,
-- so this index is created in raw SQL and lives outside the Prisma model
-- (the comment block on EmailVerificationCode documents the intent).
--
-- Concurrent EmailOtpService.start() calls for the same email now race
-- on this index: one wins the insert, the other fails with P2002 and the
-- service surfaces that as a cooldown response (same semantic as if the
-- caller had requested a second code within the 30s window).
CREATE UNIQUE INDEX "EmailVerificationCode_one_active_per_email"
  ON "EmailVerificationCode" ("emailLowercase")
  WHERE "consumedAt" IS NULL;
