-- Defense-in-depth: a CSPRNG bug or accidental token reuse must surface as
-- an insert error rather than a silently-shared device row. Table is empty
-- at the point this lands (paired with the model's introduction migration);
-- no duplicate-removal step needed.

-- CreateIndex
CREATE UNIQUE INDEX "TrustedDevice_tokenHash_key" ON "TrustedDevice"("tokenHash");
