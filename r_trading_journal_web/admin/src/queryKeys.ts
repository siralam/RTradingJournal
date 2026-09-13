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
  supportRequests: (params: {
    page: number;
    pageSize: number;
    type: string | null;
    category: string | null;
  }) => ['admin', 'supportRequests', params] as const,
  supportRequest: (id: string) => ['admin', 'supportRequest', id] as const,
  roadmap: ['admin', 'roadmap'] as const,
  unreconciledCloses: (params: { page: number; pageSize: number }) =>
    ['admin', 'unreconciledCloses', params] as const,
  supportAttachment: (id: string) =>
    ['admin', 'supportAttachment', id] as const,
};
