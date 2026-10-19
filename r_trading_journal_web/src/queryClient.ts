import { QueryClient } from '@tanstack/react-query';

/**
 * Shared TanStack Query client factory — the single source of truth for the
 * cache-tuning defaults, used by BOTH app entries (`src/main.tsx` and
 * `admin/src/main.tsx`, ADR-52) so the two apps can never silently diverge.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5 * 60 * 1000,
        gcTime: 10 * 60 * 1000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}
