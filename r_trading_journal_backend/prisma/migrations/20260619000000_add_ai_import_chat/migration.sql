-- AlterEnum
-- New non-terminal status for AI-import (source=AI) chat sessions. Appended last
-- to match the physical Postgres enum order. The single-WIP partial unique index
-- (`import_sessions_one_active_per_user WHERE status NOT IN
-- ('COMMITTED','DISCARDED')`) covers it automatically — no index change.
ALTER TYPE "ImportSessionStatus" ADD VALUE 'AI_CHATTING';

-- CreateTable
CREATE TABLE "import_chat_messages" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_chat_files" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_chat_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "import_chat_messages_sessionId_seq_idx" ON "import_chat_messages"("sessionId", "seq");

-- CreateIndex
CREATE INDEX "import_chat_files_sessionId_seq_idx" ON "import_chat_files"("sessionId", "seq");

-- AddForeignKey
ALTER TABLE "import_chat_messages" ADD CONSTRAINT "import_chat_messages_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "import_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_chat_files" ADD CONSTRAINT "import_chat_files_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "import_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
