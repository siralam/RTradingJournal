-- Per-user "sign out other sessions" watermark. JwtStrategy treats this the
-- same way as passwordChangedAt: tokens whose `iat` is older are rejected.
-- Nullable (default = never revoked); the column is set explicitly when the
-- user invokes /auth/sign-out-other-sessions, and the controller then re-
-- issues a fresh JWT so the acting session keeps working.
ALTER TABLE "User"
  ADD COLUMN "sessionsRevokedAt" TIMESTAMP(3);
