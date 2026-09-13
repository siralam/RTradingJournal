import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  assignAdminRole,
  createAdminRole,
  deleteAdminRole,
  getAdminAiUsage,
  getAdminUnreconciledCloses,
  getAdminRoles,
  getAdminSupportAttachment,
  getAdminSupportRequest,
  getAdminSupportRequests,
  getAdminUserDetail,
  getAdminUsers,
  getEntitlementCatalog,
  resetAdminUserAiUsage,
  sendAdminAnnouncement,
  signOutAdminUserSessions,
  unassignAdminRole,
  unlockAdminUser,
  updateAdminRole,
  getAdminRoadmap,
  createAdminRoadmapItem,
  updateAdminRoadmapItem,
  deleteAdminRoadmapItem,
  reorderAdminRoadmap,
} from './api';
import type { UpdateRoadmapItemInput } from './api';
import type { AnnouncementInput } from './api';
import type { SupportRequestCategory, SupportRequestType } from './types';
import { adminQueryKeys } from './queryKeys';

/**
 * Admin panel data hooks (ADR-44 amendment). Queries are enabled by the
 * caller only when the settings `isAdmin` flag is true — a non-admin hitting
 * them would just get 404s. Mutations invalidate the whole `admin` subtree:
 * coarse, but every admin view is cheap and the panel is a single-actor
 * surface, so precision invalidation isn't worth the bookkeeping.
 */

export function useAdminUsers(
  params: { page: number; pageSize: number; search: string },
  enabled = true,
) {
  return useQuery({
    queryKey: adminQueryKeys.users(params),
    queryFn: () =>
      getAdminUsers({
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
      }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useAdminUserDetail(id: string | null) {
  return useQuery({
    queryKey: adminQueryKeys.userDetail(id ?? ''),
    queryFn: () => getAdminUserDetail(id ?? ''),
    enabled: !!id,
  });
}

export function useAdminRoles(enabled = true) {
  return useQuery({
    queryKey: adminQueryKeys.roles,
    queryFn: getAdminRoles,
    enabled,
  });
}

export function useEntitlementCatalog(enabled = true) {
  return useQuery({
    queryKey: adminQueryKeys.entitlementCatalog,
    queryFn: getEntitlementCatalog,
    enabled,
    // The catalog is code-side and only changes with a deploy.
    staleTime: Infinity,
  });
}

export function useAdminAiUsage(
  params: { month: string | null; page: number; pageSize: number },
  enabled = true,
) {
  return useQuery({
    queryKey: adminQueryKeys.aiUsage(params),
    queryFn: () =>
      getAdminAiUsage({
        month: params.month ?? undefined,
        page: params.page,
        pageSize: params.pageSize,
      }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useAdminUnreconciledCloses(params: {
  page: number;
  pageSize: number;
}) {
  return useQuery({
    queryKey: adminQueryKeys.unreconciledCloses(params),
    queryFn: () => getAdminUnreconciledCloses(params),
    placeholderData: keepPreviousData,
  });
}

function useInvalidateAdmin() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: adminQueryKeys.all });
}

export function useAssignAdminRole() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: ({
      userId,
      roleId,
      expiresAt,
    }: {
      userId: string;
      roleId: string;
      expiresAt?: string | null;
    }) => assignAdminRole(userId, { roleId, expiresAt }),
    onSuccess: invalidate,
  });
}

export function useUnassignAdminRole() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: ({ userId, roleId }: { userId: string; roleId: string }) =>
      unassignAdminRole(userId, roleId),
    onSuccess: invalidate,
  });
}

export function useCreateAdminRole() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: createAdminRole,
    onSuccess: invalidate,
  });
}

export function useUpdateAdminRole() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      /** Null explicitly clears the label (PUT-replace). */
      label?: string | null;
      entitlements: Record<string, string | boolean>;
    }) => updateAdminRole(id, data),
    onSuccess: invalidate,
  });
}

export function useDeleteAdminRole() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: deleteAdminRole,
    onSuccess: invalidate,
  });
}

export function useUnlockAdminUser() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: unlockAdminUser,
    onSuccess: invalidate,
  });
}

export function useSignOutAdminUserSessions() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: signOutAdminUserSessions,
    onSuccess: invalidate,
  });
}

export function useResetAdminUserAiUsage() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: resetAdminUserAiUsage,
    onSuccess: invalidate,
  });
}

export function useSendAdminAnnouncement() {
  return useMutation({
    mutationFn: (input: AnnouncementInput) => sendAdminAnnouncement(input),
  });
}

export function useAdminSupportRequests(
  params: {
    page: number;
    pageSize: number;
    type: SupportRequestType | null;
    category: SupportRequestCategory | null;
  },
  enabled = true,
) {
  return useQuery({
    queryKey: adminQueryKeys.supportRequests(params),
    queryFn: () => getAdminSupportRequests(params),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * `gcTime: 0` for the same reason as the attachment below: the message body
 * is user-submitted content, and the id is deliberately never cleared when
 * the dialog closes, so without this a closed request's full text would sit
 * in the cache for the life of the tab.
 */
export function useAdminSupportRequest(id: string | null) {
  return useQuery({
    queryKey: adminQueryKeys.supportRequest(id ?? ''),
    queryFn: () => getAdminSupportRequest(id as string),
    enabled: id !== null,
    gcTime: 0,
  });
}

/**
 * Fetches the screenshot as a Blob. Only enabled for a request that actually
 * HAS a readable attachment — the endpoint 404s otherwise, and asking anyway
 * would turn "this user sent no screenshot" into an error state.
 *
 * `gcTime: 0` keeps user-submitted image data out of the cache once the
 * dialog closes; the component owns the object URL built from it and revokes
 * it on unmount.
 */
export function useAdminSupportAttachment(id: string | null) {
  return useQuery({
    queryKey: adminQueryKeys.supportAttachment(id ?? ''),
    queryFn: () => getAdminSupportAttachment(id as string),
    enabled: id !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

// --- Roadmap ----------------------------------------------------------------

export function useAdminRoadmap(enabled = true) {
  return useQuery({
    queryKey: adminQueryKeys.roadmap,
    queryFn: getAdminRoadmap,
    enabled,
  });
}

export function useCreateAdminRoadmapItem() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: createAdminRoadmapItem,
    onSuccess: invalidate,
  });
}

export function useUpdateAdminRoadmapItem() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & UpdateRoadmapItemInput) =>
      updateAdminRoadmapItem(id, input),
    onSuccess: invalidate,
  });
}

export function useDeleteAdminRoadmapItem() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: deleteAdminRoadmapItem,
    onSuccess: invalidate,
  });
}

/**
 * Reorder. Invalidates like every other mutation rather than seeding the
 * cache from the returned list: the server's answer is authoritative either
 * way, and a refetch also picks up anything else that changed in the window
 * this tab was stale.
 */
export function useReorderAdminRoadmap() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: reorderAdminRoadmap,
    onSuccess: invalidate,
  });
}
