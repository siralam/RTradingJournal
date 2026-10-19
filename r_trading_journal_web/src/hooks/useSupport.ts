import { useMutation } from '@tanstack/react-query';
import { createSupportRequest } from '../utils/api';
import type { CreateSupportRequestInput } from '../utils/api';

/**
 * Submits a Help & Feedback report (`DECISIONS.md` ADR-73).
 *
 * No cache invalidation: the submission is write-once and the user has no
 * view that could show it, so there is nothing to refetch.
 */
export function useCreateSupportRequest() {
  return useMutation({
    mutationFn: (input: CreateSupportRequestInput) =>
      createSupportRequest(input),
  });
}
