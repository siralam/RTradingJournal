import { useMutation, useQuery } from '@tanstack/react-query';
import { getLlmModels, sendLlmChat } from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * The models the user may pick from (`GET /llm/models`). The catalog changes
 * slowly and the backend already caches it, so we keep it fresh for a while
 * client-side too. A 503 here means AI is not configured on the server — the
 * caller hides the AI feature.
 */
export function useLlmModels(enabled = true) {
  return useQuery({
    queryKey: queryKeys.llm.models,
    queryFn: getLlmModels,
    enabled,
    staleTime: 60 * 60 * 1000, // 1h — matches the backend catalog cache
    retry: false, // a 503 (not configured) must surface, not retry
  });
}

/** One non-streaming chat turn (`POST /llm/chat`). The caller owns the message
 * history and appends the reply on success. */
export function useLlmChat() {
  return useMutation({ mutationFn: sendLlmChat });
}
