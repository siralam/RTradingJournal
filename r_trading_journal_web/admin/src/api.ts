import {
  AdminAiUsageRow,
  AdminRoadmapItem,
  AdminUnreconciledClose,
  AdminRole,
  AdminSupportRequestDetail,
  AdminSupportRequestListItem,
  AdminUserDetail,
  AdminUserListItem,
  EntitlementCatalogEntry,
  RoadmapContentInput,
  SupportRequestCategory,
  SupportRequestType,
} from './types';
import { Decimal, parseDecimalOrZero } from '@/utils/decimal';
import {
  apiClient,
  apiClientBlob,
  PaginatedResponse,
} from '@/utils/api/client';
import {
  WireAdminAiUsageRow,
  WireAdminUnreconciledClose,
  WireAdminUserDetail,
  parseAdminAiUsageRow,
  parseAdminUnreconciledClose,
  parseAdminUserDetail,
} from './parsers';

/**
 * Admin-only API (ADR-44 admin-panel amendment; contract in
 * API_CONTRACTS.md → Admin). Every endpoint 404s for non-admins — the
 * `isAdmin` flag on user settings only gates the UI shell.
 */

export interface AdminUsersQuery {
  page?: number;
  pageSize?: number;
  search?: string;
}

export function getAdminUsers({
  page = 1,
  pageSize = 50,
  search,
}: AdminUsersQuery = {}): Promise<PaginatedResponse<AdminUserListItem>> {
  return apiClient('/admin/users', {
    params: { page, pageSize, ...(search ? { search } : {}) },
  });
}

export async function getAdminUserDetail(id: string): Promise<AdminUserDetail> {
  const raw = await apiClient<WireAdminUserDetail>(
    `/admin/users/${encodeURIComponent(id)}`,
  );
  return parseAdminUserDetail(raw);
}

// ── Roles ────────────────────────────────────────────────────────────────────

export function getAdminRoles(): Promise<AdminRole[]> {
  return apiClient('/admin/roles');
}

export function createAdminRole(data: {
  name: string;
  label?: string;
  entitlements: Record<string, string | boolean>;
}): Promise<AdminRole> {
  return apiClient('/admin/roles', { method: 'POST', body: data });
}

/**
 * PUT-replace: name is immutable; label + entitlements are replaced. `label:
 * null` EXPLICITLY clears the label (never rely on omission to clear — the
 * omit-≠-clear convention; the backend accepts null via @IsOptional).
 */
export function updateAdminRole(
  id: string,
  data: {
    label?: string | null;
    entitlements: Record<string, string | boolean>;
  },
): Promise<AdminRole> {
  return apiClient(`/admin/roles/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: data,
  });
}

export function deleteAdminRole(id: string): Promise<void> {
  return apiClient(`/admin/roles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function getEntitlementCatalog(): Promise<EntitlementCatalogEntry[]> {
  return apiClient('/admin/entitlement-catalog');
}

// ── Role assignment ─────────────────────────────────────────────────────────

export function assignAdminRole(
  userId: string,
  data: { roleId: string; expiresAt?: string | null },
): Promise<unknown> {
  return apiClient(`/admin/users/${encodeURIComponent(userId)}/roles`, {
    method: 'POST',
    body: data,
  });
}

export function unassignAdminRole(
  userId: string,
  roleId: string,
): Promise<void> {
  return apiClient(
    `/admin/users/${encodeURIComponent(userId)}/roles/${encodeURIComponent(roleId)}`,
    { method: 'DELETE' },
  );
}

// ── Remediation ─────────────────────────────────────────────────────────────

export function unlockAdminUser(userId: string): Promise<void> {
  return apiClient(`/admin/users/${encodeURIComponent(userId)}/unlock`, {
    method: 'POST',
  });
}

export function signOutAdminUserSessions(userId: string): Promise<void> {
  return apiClient(
    `/admin/users/${encodeURIComponent(userId)}/sign-out-sessions`,
    { method: 'POST' },
  );
}

export function resetAdminUserAiUsage(userId: string): Promise<void> {
  return apiClient(
    `/admin/users/${encodeURIComponent(userId)}/reset-ai-usage`,
    { method: 'POST' },
  );
}

// ── AI usage report ─────────────────────────────────────────────────────────

export interface AdminAiUsageQuery {
  /** UTC calendar month "YYYY-MM"; omit for the current month. */
  month?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminAiUsagePage {
  month: string;
  totalSpentUsd: Decimal;
  data: AdminAiUsageRow[];
  pagination: PaginatedResponse<never>['pagination'];
}

interface WireAdminAiUsagePage {
  month: string;
  totalSpentUsd: string;
  data: WireAdminAiUsageRow[];
  pagination: PaginatedResponse<never>['pagination'];
}

export async function getAdminAiUsage({
  month,
  page = 1,
  pageSize = 50,
}: AdminAiUsageQuery = {}): Promise<AdminAiUsagePage> {
  const raw = await apiClient<WireAdminAiUsagePage>('/admin/ai-usage', {
    params: { page, pageSize, ...(month ? { month } : {}) },
  });
  return {
    ...raw,
    totalSpentUsd: parseDecimalOrZero(raw.totalSpentUsd),
    data: raw.data.map(parseAdminAiUsageRow),
  };
}

// ── Data health ─────────────────────────────────────────────────────────────

export interface AdminUnreconciledClosesPage {
  /** A row is listed once its date is more than this many days in the past. */
  thresholdDays: number;
  data: AdminUnreconciledClose[];
  pagination: PaginatedResponse<never>['pagination'];
}

interface WireAdminUnreconciledClosesPage {
  thresholdDays: number;
  data: WireAdminUnreconciledClose[];
  pagination: PaginatedResponse<never>['pagination'];
}

export async function getAdminUnreconciledCloses({
  page = 1,
  pageSize = 50,
}: {
  page?: number;
  pageSize?: number;
} = {}): Promise<AdminUnreconciledClosesPage> {
  const raw = await apiClient<WireAdminUnreconciledClosesPage>(
    '/admin/data-health/unreconciled-closes',
    { params: { page, pageSize } },
  );
  return { ...raw, data: raw.data.map(parseAdminUnreconciledClose) };
}

// ── Announcements ───────────────────────────────────────────────────────────

export interface AnnouncementContent {
  title?: string;
  body: string;
}

export interface AnnouncementInput {
  audience: 'all' | 'user';
  /** Required when audience is "user". */
  userId?: string;
  en: AnnouncementContent;
  /** zh-TW recipients fall back to `en` when omitted. */
  zhTW?: AnnouncementContent;
  url?: string;
}

export function sendAdminAnnouncement(
  data: AnnouncementInput,
): Promise<{ recipientCount: number }> {
  return apiClient('/admin/announcements', { method: 'POST', body: data });
}

// ── Support requests (Help & Feedback triage) ────────────────────────

export interface AdminSupportRequestsQuery {
  page?: number;
  pageSize?: number;
  type?: SupportRequestType | null;
  category?: SupportRequestCategory | null;
}

export function getAdminSupportRequests({
  page = 1,
  pageSize = 25,
  type,
  category,
}: AdminSupportRequestsQuery = {}): Promise<
  PaginatedResponse<AdminSupportRequestListItem>
> {
  return apiClient('/admin/support-requests', {
    params: {
      page,
      pageSize,
      ...(type ? { type } : {}),
      ...(category ? { category } : {}),
    },
  });
}

export function getAdminSupportRequest(
  id: string,
): Promise<AdminSupportRequestDetail> {
  return apiClient(`/admin/support-requests/${encodeURIComponent(id)}`);
}

/**
 * Fetches the screenshot bytes. 404s when there is nothing readable, so only
 * call it for a request whose `attachment` is STORED.
 *
 * Binary rather than a presigned URL: the console's CSP allows
 * `img-src 'self' data: blob:` and cannot name the bucket's origin, which is
 * runtime configuration while the policy is baked at image build.
 * The caller turns this into an object URL and must revoke it.
 */
export function getAdminSupportAttachment(id: string): Promise<Blob> {
  return apiClientBlob(
    `/admin/support-requests/${encodeURIComponent(id)}/attachment`,
  );
}

// --- Roadmap ------------------------------------------
// Callers must switch on `errorCode` (`ROADMAP_FULL`, `ROADMAP_REORDER_STALE`),
// never on the server's message: it is English-only and not meant for display.

export function getAdminRoadmap(): Promise<AdminRoadmapItem[]> {
  return apiClient('/admin/roadmap');
}

export interface CreateRoadmapItemInput {
  en: RoadmapContentInput;
  /** Omit for "no Chinese variant"; the server stores nulls. */
  zhTW?: RoadmapContentInput;
  isPublished?: boolean;
}

export function createAdminRoadmapItem(
  input: CreateRoadmapItemInput,
): Promise<AdminRoadmapItem> {
  return apiClient('/admin/roadmap', {
    method: 'POST',
    body: input as unknown as Record<string, unknown>,
  });
}

/**
 * Partial update. The three states of `zhTW` are distinct and all reachable:
 * OMITTED leaves the stored translation alone, an object replaces it, and an
 * explicit `null` clears it. Blank strings are rejected by the server, so
 * they are never the way to remove one.
 */
export interface UpdateRoadmapItemInput {
  en?: RoadmapContentInput;
  zhTW?: RoadmapContentInput | null;
  isPublished?: boolean;
}

export function updateAdminRoadmapItem(
  id: string,
  input: UpdateRoadmapItemInput,
): Promise<AdminRoadmapItem> {
  return apiClient(`/admin/roadmap/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input as unknown as Record<string, unknown>,
  });
}

export function deleteAdminRoadmapItem(id: string): Promise<void> {
  return apiClient(`/admin/roadmap/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/**
 * Rewrites the WHOLE ordering and returns the fresh list.
 *
 * The id set must match the live set exactly; a mismatch is a 400 carrying
 * `ROADMAP_REORDER_STALE`, which means this tab is working from a list that
 * changed elsewhere and should refetch rather than retry.
 */
export function reorderAdminRoadmap(
  ids: string[],
): Promise<AdminRoadmapItem[]> {
  return apiClient('/admin/roadmap/reorder', {
    method: 'POST',
    body: { ids },
  });
}
