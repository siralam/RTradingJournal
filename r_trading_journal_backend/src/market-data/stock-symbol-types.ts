/**
 * The single source of truth for "which Finnhub security `type` values do we
 * treat as a stock-like, selectable listing" — exchange-listed, priced in fiat,
 * compatible with our quantity / price / cost model.
 *
 * Shared by BOTH the interactive symbol search (`/search`, per-query) and the
 * daily off-hours universe enumeration (`/stock/symbol?exchange=US`, bulk —
 * ADR-49). Finnhub uses the SAME `type` vocabulary on both endpoints, so the one
 * whitelist governs both; extracting it means the two paths can never drift on
 * "what counts as a stock" — the invariant this module owns (see
 * `.agent/rules/technical-best-practises.md`).
 */
export const STOCK_LIKE_TYPES: ReadonlySet<string> = new Set([
  'Common Stock',
  'Equity', // Finnhub catch-all for equities
  'Preferred Stock',
  'REIT',
  'ETP', // Exchange Traded Products (ETFs, tracker funds)
  'ETN', // Exchange Traded Notes
  'ADR', // American Depositary Receipt
  'GDR', // Global Depositary Receipt
  'Canadian DR', // Canadian depositary receipt
  'SDR', // Swedish Depositary Receipt
  'NVDR', // Non-Voting Depositary Receipt (Thailand)
  'CDI', // CHESS Depositary Interest (Australia)
  'Receipt', // Generic depositary receipt
  'NY Reg Shrs', // NY-registered ordinary shares (e.g. ASML, Unilever NV)
  'Dutch Cert', // Dutch certificates
  'Foreign Sh.', // Foreign-listed ordinary shares
  'Savings Share', // Italian savings shares
  'Stapled Security', // Stapled securities (AU/SG REIT-style)
  'Unit', // Trust / MLP units
  'Ltd Part', // Limited partnership units
  'MLP', // Master Limited Partnership
  'Royalty Trust',
  'Tracking Stock',
  'Closed-End Fund', // Trades like equity on exchange
]);

/** True if `type` is one of the stock-like listing types we ingest. */
export function isStockLikeType(type: string): boolean {
  return STOCK_LIKE_TYPES.has(type);
}
