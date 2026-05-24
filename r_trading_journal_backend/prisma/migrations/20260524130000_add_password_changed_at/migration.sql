-- Track the last time the user's password changed. JwtStrategy compares this
-- against the JWT `iat` claim and rejects older tokens, so changing the
-- password invalidates every existing session immediately.
--
-- Backfill: anchor existing rows to "createdAt" rather than "now()". If we
-- used CURRENT_TIMESTAMP, every already-logged-in user would be force-logged-
-- out at deploy time (every existing JWT has iat < passwordChangedAt). Using
-- createdAt means session-invalidation only kicks in for password changes
-- that happen AFTER this migration runs — the desired behaviour.
ALTER TABLE "User"
  ADD COLUMN "passwordChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "User" SET "passwordChangedAt" = "createdAt";
