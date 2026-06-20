-- Replace the non-unique (sessionId, seq) index with a UNIQUE one: it is the DB
-- backstop for the AI-chat seq invariant (seq is assigned count()+create under the
-- session's single-flight status claim; a regression that lets two writers collide
-- now fails loudly with P2002 instead of silently duplicating a turn). The unique
-- index also serves the same read path the old index did. This drops the ordinary
-- index `import_chat_messages_sessionId_seq_idx` — NOT the single-WIP partial
-- unique index, so the partial-index guard is unaffected.
DROP INDEX "import_chat_messages_sessionId_seq_idx";

CREATE UNIQUE INDEX "import_chat_messages_sessionId_seq_key" ON "import_chat_messages"("sessionId", "seq");
