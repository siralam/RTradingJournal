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
