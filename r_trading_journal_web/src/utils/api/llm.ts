import type { LlmChatMessage, LlmChatResult, LlmModel } from '../../types';
import { apiClient } from './client';

/**
 * LLM (AI chat) API — first AI infra (API_CONTRACTS.md "LLM", ADR-43). Both
 * endpoints return 503 (`ApiError.status === 503`) when the server has no
 * `OPENROUTER_API_KEY`; callers hide the AI feature on 503. Milestone 1 is a
 * plain chat with NO import context.
 */

/** The models the dropdown offers — the live free models, server-cached. */
export async function getLlmModels(): Promise<LlmModel[]> {
  return apiClient<LlmModel[]>('/llm/models');
}

export interface SendLlmChatInput {
  model: string;
  /** The conversation so far, oldest first. */
  messages: LlmChatMessage[];
}

/** One non-streaming chat turn. Throws an `ApiError` on 429 (provider rate
 * limited — the UI offers retry / another model), 400 (bad model), 502
 * (upstream failure), or 503 (not configured). */
export async function sendLlmChat(
  input: SendLlmChatInput,
): Promise<LlmChatResult> {
  return apiClient<LlmChatResult>('/llm/chat', {
    method: 'POST',
    body: input,
  });
}
