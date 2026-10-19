import type { Wire } from '@/utils/api/parsers';
import { parseDecimal, parseDecimalOrZero } from '@/utils/decimal';
import {
  AdminAiUsageRow,
  AdminUnreconciledClose,
  AdminUserAiUsage,
  AdminUserDetail,
} from './types';

// Admin wire shapes + ingress parsers (ADR-44 amendment; contract in
// API_CONTRACTS.md → Admin). The shallow Wire<T> mapper doesn't reach into
// nested objects, so the nested aiUsage shape is overridden explicitly.

export type WireAdminUserAiUsage = Wire<AdminUserAiUsage>;
export type WireAdminUserDetail = Omit<Wire<AdminUserDetail>, 'aiUsage'> & {
  aiUsage: WireAdminUserAiUsage;
};
export type WireAdminAiUsageRow = Wire<AdminAiUsageRow>;

export const parseAdminUserDetail = (
  w: WireAdminUserDetail,
): AdminUserDetail => ({
  ...w,
  aiUsage: {
    ...w.aiUsage,
    // Both are guaranteed non-null strings on the wire ("0" spend is genuine;
    // the cap floor always exists) — OrZero only normalises the type.
    spentUsd: parseDecimalOrZero(w.aiUsage.spentUsd),
    capUsd: parseDecimalOrZero(w.aiUsage.capUsd),
  },
});

export const parseAdminAiUsageRow = (
  w: WireAdminAiUsageRow,
): AdminAiUsageRow => ({
  ...w,
  spentUsd: parseDecimalOrZero(w.spentUsd),
  // Null for a past month (historical caps unknown) — stays null, never 0.
  capUsd: parseDecimal(w.capUsd),
});

export type WireAdminUnreconciledClose = Wire<AdminUnreconciledClose>;

export const parseAdminUnreconciledClose = (
  w: WireAdminUnreconciledClose,
): AdminUnreconciledClose => ({
  ...w,
  // Never null on the wire today. If it ever fails to parse, it becomes a gap
  // (`--`), never a fabricated 0 price.
  close: parseDecimal(w.close),
});
