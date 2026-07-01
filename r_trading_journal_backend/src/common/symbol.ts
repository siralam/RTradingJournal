/**
 * Pure, framework-free symbol-canonicalisation helper shared across modules.
 * It is the SINGLE source of truth for the canonical (unpadded) form of a
 * numeric exchange code, so every producer of a `canonicalSymbol` agrees:
 *   - the import pipeline's row validator (the one point where a user-entered
 *     symbol is canonicalised, flowing through preview / grouping / resolution
 *     / commit), and
 *   - the HKEX universe enumeration (market-data), which must emit the exact
 *     same form as import / manual entry or it would create duplicate assets
 *     ("0700.HK" and "700.HK" are two different `canonicalSymbol` strings).
 * Lives in `common/` so both the (higher-layer) import module and the
 * (lower-layer) market-data module can depend on it without a cycle.
 */

/**
 * Strip leading zeros from a PURELY-NUMERIC base ("0700.HK" → "700.HK",
 * "0700" → "700", "00001.HK" → "1.HK"). Numeric-exchange codes (HK, etc.) are not
 * zero-significant, so the asset master + Finnhub search + import + manual entry all
 * store this ONE unpadded canonical form (→ no duplicate assets), and a zero-padded
 * input must normalise to find — and display as — the real instrument. (Yahoo's chart
 * API is the exception: it wants the 4-digit-padded `.HK` form, so `YahooProvider`
 * re-pads at query time via `toYahooSymbol` — per-provider translation, not a change to
 * this canonical form.) A non-numeric base ("AAPL", "VOD.L", "BRK.B") is returned
 * unchanged. At least one digit is kept ("0.HK" stays "0.HK").
 */
export function normalizeNumericTicker(symbol: string): string {
  const dot = symbol.indexOf('.');
  const base = dot === -1 ? symbol : symbol.slice(0, dot);
  const suffix = dot === -1 ? '' : symbol.slice(dot);
  if (!/^\d+$/.test(base)) return symbol;
  const stripped = base.replace(/^0+/, '') || '0';
  return stripped + suffix;
}
