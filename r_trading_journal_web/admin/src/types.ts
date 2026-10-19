import { Decimal } from '@/utils/decimal';

// Admin console domain types (ADR-44 admin-panel amendment; repackaged into
// the separate admin app by ADR-52; contract in API_CONTRACTS.md -> Admin).

export interface AdminUserRole {
  roleId: string;
  name: string;
  label: string | null;
  /** When the role was granted (ISO 8601). */
  grantedAt: string;
  /** Null = never expires. A past instant = grant is expired but still listed. */
  expiresAt: string | null;
}

export interface AdminUserListItem {
  id: string;
  email: string;
  name: string;
  /** Signup instant (ISO 8601). */
  createdAt: string;
  roles: AdminUserRole[];
}

export interface AdminUserAiUsage {
  /** UTC calendar month the figures cover, e.g. "2026-07". */
  periodMonth: string;
  /** Accrued spend this month, USD. A genuine 0 when no ledger row exists. */
  spentUsd: Decimal;
  /** Composed effective monthly cap, USD (floor applies — always present). */
  capUsd: Decimal;
}

export interface AdminUserDetail extends AdminUserListItem {
  /** False = federated-only account (email+password login blocked). */
  hasPassword: boolean;
  /** Linked federated providers, e.g. ["google"]. */
  identityProviders: string[];
  /** Raw lockout instant — locked iff in the future; null = never/cleared. */
  lockedUntil: string | null;
  /** Trial auto-expiry instant (server-computed); null = no trial role held. */
  trialEndsAt: string | null;
  aiUsage: AdminUserAiUsage;
}

export interface AdminRole {
  id: string;
  name: string;
  label: string | null;
  /** Stored ability map { entitlementKey: value } (decimal values as strings). */
  entitlements: Record<string, string | boolean>;
}

export interface EntitlementCatalogEntry {
  key: string;
  type: 'decimal' | 'boolean';
  compose: 'max' | 'or';
  /** Floor value: decimal string for decimal keys, boolean for boolean keys. */
  default: string | boolean;
}

export interface AdminAiUsageRow {
  userId: string;
  email: string;
  name: string;
  spentUsd: Decimal;
  /**
   * Composed effective cap — current month only. Null for a past month
   * (historical caps are not stored; never rendered as a fabricated value).
   */
  capUsd: Decimal | null;
}

/**
 * A provisional stock close the provider never replaced with its settled bar
 * within the threshold (ADR-76; contract in API_CONTRACTS.md → Admin).
 */
export interface AdminUnreconciledClose {
  /** History key — the canonical symbol, e.g. "2828.HK". */
  ticker: string;
  /** Trading day the close belongs to, UTC "YYYY-MM-DD". */
  date: string;
  /** Our own post-session live price, in `currency`. Null only if unparseable. */
  close: Decimal | null;
  currency: string;
  /** Non-deleted positions reading this key. 0 is genuine (e.g. a benchmark). */
  positionCount: number;
  isBenchmark: boolean;
}

export type SupportRequestType = 'HELP' | 'FEEDBACK';

export type SupportRequestCategory =
  | 'BUG'
  | 'DATA'
  | 'ACCOUNT'
  | 'FEATURE_REQUEST'
  | 'OTHER';

/**
 * What happened to the screenshot. FAILED matters in triage: the submitter was
 * told it was not saved, so their message may still refer to an image that is
 * not there.
 */
export type SupportAttachmentOutcome = 'NONE' | 'STORED' | 'FAILED';

export interface AdminSupportRequestListItem {
  id: string;
  type: SupportRequestType;
  category: SupportRequestCategory;
  title: string;
  userEmail: string;
  attachment: SupportAttachmentOutcome;
  createdAt: string;
}

export interface AdminSupportRequestDetail extends AdminSupportRequestListItem {
  content: string;
  /** Client-supplied context: display only, never parsed. */
  appVersion: string | null;
  userAgent: string | null;
  attachmentMimeType: string | null;
  attachmentBytes: number | null;
}

/**
 * One roadmap entry as the admin list returns it (`GET /admin/roadmap`).
 *
 * Both language variants arrive raw. "Absent" is always `null`, never `""` —
 * the write path normalises blanks and a DB constraint backs it up, so a null
 * here means "not translated" and nothing else, which is what lets the table
 * mark a missing translation honestly.
 */
export interface AdminRoadmapItem {
  id: string;
  timeLabelEn: string | null;
  timeLabelZhTw: string | null;
  titleEn: string;
  titleZhTw: string | null;
  descriptionEn: string | null;
  descriptionZhTw: string | null;
  sortOrder: number;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One language variant, as the create/update body nests it. */
export interface RoadmapContentInput {
  timeLabel?: string;
  title: string;
  /** Optional: omitted for a title-only entry, and the server stores null. */
  description?: string;
}
