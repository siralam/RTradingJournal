import { BadRequestException } from '@nestjs/common';

/**
 * Single source of truth for personal API token scopes.
 *
 * Every route opted into API-token auth declares one required scope via
 * `@AllowApiToken(scope)`. Unknown scope strings stored in the DB or passed
 * at token creation are rejected (fail-closed).
 */
export const API_TOKEN_SCOPES = [
  /** Portfolio NAV, daily P&L, NAV history, positions/transactions/cashflows/FX/tags/recurring reads, and read-only user settings. */
  'portfolio:read',
  /** Transactions and performance data export (`GET /export/*`). */
  'export:read',
  /** Market data reads (stock search, crypto coin list, quotes, FX rates, benchmark history). */
  'market:read',
  /** Create, update, and single soft-delete on journal entities (positions, transactions, cashflows, FX, tags, recurring). Never bulk-delete or account/settings mutations. */
  'journal:write',
  /** Trigger IBKR Flex syncs and list, edit, approve, dismiss, or restore staged inbox items. Never exposes Flex token or connection management routes. */
  'broker:sync',
] as const;

export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

const SCOPE_SET: ReadonlySet<string> = new Set(API_TOKEN_SCOPES);

export function isApiTokenScope(value: string): value is ApiTokenScope {
  return SCOPE_SET.has(value);
}

/**
 * Validates and deduplicates a scope list, preserving the canonical catalog
 * order. Rejects empty lists and any unknown scope name.
 */
export function normalizeAndValidateScopes(
  scopes: readonly string[],
): ApiTokenScope[] {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new BadRequestException(
      `At least one valid scope is required (${API_TOKEN_SCOPES.join(', ')})`,
    );
  }
  const seen = new Set<ApiTokenScope>();
  for (const raw of scopes) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!isApiTokenScope(trimmed)) {
      throw new BadRequestException(
        `Unknown API token scope "${String(raw)}". Valid scopes: ${API_TOKEN_SCOPES.join(', ')}`,
      );
    }
    seen.add(trimmed);
  }
  return API_TOKEN_SCOPES.filter((s) => seen.has(s));
}
