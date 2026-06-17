import { useMutation, useQuery } from '@tanstack/react-query';
import { getLlmModels, sendLlmChat } from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * The models the user may pick from (`GET /llm/models`). This is the backend's
 * configured allow-list (app policy — DeepSeek V4 Flash today), so it rarely
 * changes; we keep it fresh for a while client-side. A 503 here means AI is not
 * configured on the server — the caller hides the AI feature.
 */
export function useLlmModels(enabled = true) {
  return useQuery({
    queryKey: queryKeys.llm.models,
    queryFn: getLlmModels,
    enabled,
    staleTime: 60 * 60 * 1000, // 1h — the allow-list is near-static
    retry: false, // a 503 (not configured) must surface, not retry
  });
}

/** One non-streaming chat turn (`POST /llm/chat`). The caller owns the message
 * history and appends the reply on success. */
export function useLlmChat() {
  return useMutation({ mutationFn: sendLlmChat });
}
