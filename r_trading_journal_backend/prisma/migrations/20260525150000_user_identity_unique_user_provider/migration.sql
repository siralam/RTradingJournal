-- One identity per (user, provider). The pre-existing
-- (provider, providerUserId) unique alone allowed a single user to
-- accumulate multiple identities of the same provider via concurrent
-- POST /auth/google/link calls.
CREATE UNIQUE INDEX "UserIdentity_userId_provider_key" ON "UserIdentity"("userId", "provider");
