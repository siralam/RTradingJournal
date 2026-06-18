import type { LlmChatMessage } from '../../llm/llm.types';

/**
 * Prompt composition for the AI file-chat — the SEAM the deferred file-first
 * import will grow into a full `composeLlmMessages`. Kept a pure function so the
 * system framing + ordering is unit-testable without the provider.
 *
 * Shape: a single server-owned SYSTEM message (the framing + the uploaded files'
 * text), then the prior conversation, then the user's new question. File text
 * lives in the system message — never a user message — so a caller cannot inject
 * a `system`-ROLE turn, and the model treats the data as authoritative context.
 * NOTE: this is a role-level guarantee only — file content / a filename can still
 * steer the model IN-BAND (e.g. text that mimics a header or "ignore the above").
 * Acceptable for this read-only verification probe (no persistence / commit);
 * the deferred structured-extraction milestone must re-validate every model output.
 */

export interface FileTextBlock {
  /** The uploaded file's name (for the `### File:` header the model sees). */
  name: string;
  /** The converted plain-text content of that file. */
  text: string;
}

export interface BuildFileChatMessagesInput {
  files: FileTextBlock[];
  /** Prior turns (user/assistant), oldest first. Empty on the first message. */
  history: LlmChatMessage[];
  /** The user's new question / instruction. */
  message: string;
}

const SYSTEM_PREAMBLE =
  'You are a careful data assistant inside a personal trading-journal app. ' +
  'The user has uploaded one or more spreadsheet/CSV files; the full plain-text ' +
  'content of each is given below, each under a "### File: <name>" header. ' +
  "Answer the user's questions about this data accurately and concisely. Base " +
  'every answer ONLY on the file content shown — if the answer is not present in ' +
  'the files, say so plainly. Do not invent numbers, rows, or columns. When you ' +
  'state a figure, it must come from the data.';

/** Render the uploaded files into the labelled block the system message carries. */
export function renderFileContext(files: FileTextBlock[]): string {
  return files.map((f) => `### File: ${f.name}\n${f.text}`).join('\n\n');
}

/** Compose the neutral message list for one AI file-chat turn. */
export function buildFileChatMessages(
  input: BuildFileChatMessagesInput,
): LlmChatMessage[] {
  const systemContent = `${SYSTEM_PREAMBLE}\n\n${renderFileContext(input.files)}`;
  return [
    { role: 'system', content: systemContent },
    ...input.history,
    { role: 'user', content: input.message },
  ];
}
