/**
 * Bounds + machine error codes for the AI structured-extraction flow (ADR-43 A1,
 * `POST /import/ai/sessions` + `/:id/messages`). The user uploads csv/xlsx + an
 * instruction; the files are converted to plain text (file-to-text.ts) and a
 * fire-and-forget worker asks the model for ONE canonical CSV, which runs through
 * the shared CSV validate pipeline and stages a preview on the session.
 *
 * Error codes are machine strings — the frontend owns the localized copy
 * (convention #15: don't model the API on display).
 */

/** Combined hard cap across ALL uploaded files (the owner's 2 MB limit). Enforced
 * by @fastify/multipart per-file at the transport layer AND as a running sum of
 * buffered bytes (combined could exceed any single-file cap). */
export const AI_IMPORT_MAX_COMBINED_BYTES = 2 * 1024 * 1024; // 2 MiB

/** Max number of files in one request — a small, defensive cap. */
export const AI_IMPORT_MAX_FILES = 10;

/** Max length of the user's typed instruction / question. */
export const AI_IMPORT_MAX_INSTRUCTION_CHARS = 8_000;

/** Max chat-history messages the client may replay (user + assistant turns). */
export const AI_IMPORT_MAX_HISTORY_MESSAGES = 40;

/**
 * Upper bound on the model's generated CSV for STRUCTURED EXTRACTION (ADR-43 A1) —
 * far larger than the Q&A answer cap because the whole output IS the data. The
 * owner asked for ~300k so a real (messy but sizeable) file is not truncated.
 *
 * ⚠ This is a REQUESTED ceiling, not a guarantee: DeepSeek V4 Flash's true output
 * limit is unverified, so OpenRouter may clamp this (fine) or, if it exceeds the
 * model's hard max, reject the request (surfaced as a failed turn). The REAL safety
 * net against a partial CSV is the `finishReason === 'length'` guard in the
 * extraction worker — a truncated reply is NEVER parsed or committed (convention 14).
 * Tune this down if the paid test shows the provider rejects it. AI extraction
 * targets small/messy files; bulk clean data still belongs in the CSV importer
 * (20,000-row cap), and a file whose converted text approaches the model's ~1M
 * context window will fail the turn anyway.
 */
export const AI_IMPORT_MAX_EXTRACTION_TOKENS = 300_000;

/**
 * Max length of the model's refusal reason (`ERROR: <reason>`) relayed into an
 * assistant chat bubble. The reason is UNTRUSTED model output (a prompt-injection
 * author can steer it), so we cap it (and the worker strips newlines/control
 * chars) before storing — a bounded, single-line bubble. Display-side escaping is
 * still the frontend's job (it renders bubbles as inert text), this is
 * defence-in-depth at the boundary that produces the string.
 */
export const AI_IMPORT_MAX_REFUSAL_REASON_CHARS = 500;

/**
 * Upper bound on the TOTAL converted plain text fed to the model — the
 * decompression / "zip bomb" backstop. A 2 MB compressed xlsx can expand to far
 * more text; if the converted size blows past this we reject rather than send a
 * runaway prompt. NOTE: this is measured AFTER exceljs has parsed the workbook
 * into memory, so it bounds the prompt/cost, not the peak parse memory — deeper
 * streaming/timeout hardening for fully untrusted input stays a tracked TODO.
 */
export const AI_IMPORT_MAX_CONVERTED_CHARS = 4_000_000; // ≈4 MB of text

// ── Machine error codes (thrown as 4xx; frontend localizes) ──────────────────
export const AiImportChatError = {
  // The request was not multipart/form-data.
  EXPECTED_MULTIPART: 'EXPECTED_MULTIPART',
  // No usable file part was present.
  MISSING_FILES: 'MISSING_FILES',
  // A file's extension is neither .csv nor .xlsx.
  UNSUPPORTED_FILE_TYPE: 'UNSUPPORTED_FILE_TYPE',
  // Combined uploaded bytes exceeded AI_IMPORT_MAX_COMBINED_BYTES.
  UPLOAD_TOO_LARGE: 'UPLOAD_TOO_LARGE',
  // More than AI_IMPORT_MAX_FILES file parts.
  TOO_MANY_FILES: 'TOO_MANY_FILES',
  // The `payload` field was missing or not valid JSON of the expected shape.
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  // The instruction/question was empty or too long.
  MISSING_INSTRUCTION: 'MISSING_INSTRUCTION',
  // The converted plain text exceeded AI_IMPORT_MAX_CONVERTED_CHARS.
  CONVERTED_TOO_LARGE: 'CONVERTED_TOO_LARGE',
  // The session already holds AI_IMPORT_MAX_HISTORY_MESSAGES turns — no more.
  CONVERSATION_TOO_LONG: 'CONVERSATION_TOO_LONG',
  // A follow-up turn arrived while an extraction turn is still in flight
  // (single-flight per session) — the client should wait for the current one.
  EXTRACTION_IN_PROGRESS: 'EXTRACTION_IN_PROGRESS',
} as const;
export type AiImportChatErrorCode =
  (typeof AiImportChatError)[keyof typeof AiImportChatError];
