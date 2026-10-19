/**
 * Neutral (provider-agnostic) constants for the LLM module.
 *
 * These are payload bounds shared by the DTO + the module — they say nothing
 * about OpenRouter. Provider-specific constants (base URL, attribution title,
 * timeout, cache TTL) live INSIDE `providers/openrouter.provider.ts` so the
 * "all OpenRouter specifics live in one file" seam holds.
 */

/** Defensive payload bounds (NOT the per-user cost/rate cap — that is a separate,
 * deferred pre-alpha task). Just stops an obviously abusive single request. */
export const MAX_CHAT_MESSAGES = 50;
export const MAX_CHAT_CONTENT_CHARS = 16_000;
export const MAX_MODEL_ID_CHARS = 200;
