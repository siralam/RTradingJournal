/**
 * Query keys for the admin console (moved out of the shared factory by
 * ADR-52 — the admin app owns its own key subtree; the apps never share a
 * QueryClient, so there is no collision risk with user-app keys).
 */
export const adminQueryKeys = {
  /** Prefix key — admin mutations invalidate this whole subtree. */
  all: ['admin'] as const,
  users: (params: { page: number; pageSize: number; search: string }) =>
    ['admin', 'users', params] as const,
  userDetail: (id: string) => ['admin', 'user', id] as const,
  roles: ['admin', 'roles'] as const,
  entitlementCatalog: ['admin', 'entitlementCatalog'] as const,
  aiUsage: (params: { month: string | null; page: number; pageSize: number }) =>
    ['admin', 'aiUsage', params] as const,
};
