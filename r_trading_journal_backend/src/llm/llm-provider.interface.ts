import type { LlmChatRequest, LlmProviderChatResult } from './llm.types';

/** DI token for the concrete LLM provider. `LlmService` injects this (not a
 * concrete class), so swapping providers is: add a new file implementing
 * `LlmProvider` + flip the `useClass` binding in `llm.module.ts`. The service,
 * controller, DTOs, and HTTP contract stay untouched. */
export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

/** The provider seam — the only surface `LlmService` knows. Implementations
 * (e.g. `OpenRouterProvider`) own all vendor/SDK specifics. The provider just
 * EXECUTES a given model; which models the app offers is app policy that lives
 * in `llm.config.ts` (not here). */
export interface LlmProvider {
  /** Whether the provider is usable (e.g. its API key is set). */
  isConfigured(): boolean;
  /** One non-streaming chat turn with whatever model the caller specifies.
   * Returns the result PLUS the call's USD cost (`LlmService` records it then
   * strips it — cost never reaches the HTTP boundary). */
  chat(request: LlmChatRequest): Promise<LlmProviderChatResult>;
}
