/**
 * Provider-neutral LLM types — the decoupling seam.
 *
 * `LlmService` and the controller speak ONLY these shapes; nothing here mentions
 * OpenRouter or the `openai` SDK. A future provider swap re-implements the
 * provider against these types without touching the service or the HTTP contract.
 */

/** Roles we support for a plain chat (no tool/function messages yet). */
export type LlmRole = 'system' | 'user' | 'assistant';

export interface LlmChatMessage {
  role: LlmRole;
  content: string;
}

/** The neutral chat input the controller/service pass around — model + the
 * conversation. The single source of truth for that shape (the validated
 * `ChatRequestDto` mirrors it at the HTTP boundary). */
export interface LlmChatInput {
  model: string;
  messages: LlmChatMessage[];
  /** Optional upper bound on the generated reply length (provider `max_tokens`).
   * Server-set per feature to cap output cost; unset → the provider default. */
  maxTokens?: number;
}

export interface LlmChatRequest extends LlmChatInput {
  /** Opaque, stable per-end-user tag for upstream abuse attribution (a hash of
   * the internal userId — never raw PII). Added by the service, not the client. */
  userTag?: string;
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LlmChatResult {
  /** The model the provider actually served (may differ from the requested id). */
  model: string;
  content: string;
  finishReason: string | null;
  /** Token usage if the provider reported it; `null` (never a fabricated 0) when
   * absent — per convention 14. */
  usage: LlmUsage | null;
}

/**
 * What a provider returns INTERNALLY to `LlmService` — the public result plus the
 * USD cost of the call. `LlmService` records the cost to the AI-usage ledger and
 * STRIPS it before returning a plain `LlmChatResult` to callers, so the dollar
 * cost never reaches the HTTP boundary (the `reachedAiUsageCap` boolean is the
 * only budget signal the client sees — DECISIONS.md ADR-44).
 */
export interface LlmProviderChatResult extends LlmChatResult {
  /** USD cost as a decimal string (convention-9 — never a float), or `null` when
   * the provider did not report it (then the call is not metered). */
  costUsd: string | null;
}

export interface LlmModel {
  id: string;
  /** Human-readable name for the dropdown. */
  label: string;
  /** Usable context window if known; `null` when the catalog omits it. */
  contextLength: number | null;
}
