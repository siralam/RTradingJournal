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
  getAdminRoles,
  getAdminUserDetail,
  getAdminUsers,
  getEntitlementCatalog,
  resetAdminUserAiUsage,
  sendAdminAnnouncement,
  signOutAdminUserSessions,
  unassignAdminRole,
  unlockAdminUser,
  updateAdminRole,
} from '../utils/api';
import type { AnnouncementInput } from '../utils/api';
import { queryKeys } from './queryKeys';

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
    queryKey: queryKeys.admin.users(params),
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
    queryKey: queryKeys.admin.userDetail(id ?? ''),
    queryFn: () => getAdminUserDetail(id ?? ''),
    enabled: !!id,
  });
}

export function useAdminRoles(enabled = true) {
  return useQuery({
    queryKey: queryKeys.admin.roles,
    queryFn: getAdminRoles,
    enabled,
  });
}

export function useEntitlementCatalog(enabled = true) {
  return useQuery({
    queryKey: queryKeys.admin.entitlementCatalog,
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
    queryKey: queryKeys.admin.aiUsage(params),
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

function useInvalidateAdmin() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.all });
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
