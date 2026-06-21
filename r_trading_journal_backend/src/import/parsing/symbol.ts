/**
 * Pure symbol canonicalisation helpers for the import pipeline. Applied in the
 * row validator (the single point where a symbol is canonicalised), so the
 * normalised form flows through the preview display, grouping, resolution, and
 * commit uniformly.
 */

/**
 * Strip leading zeros from a PURELY-NUMERIC base ("0700.HK" → "700.HK",
 * "0700" → "700", "00001.HK" → "1.HK"). Numeric-exchange codes (HK, etc.) are not
 * zero-significant and the asset master / provider store the unpadded form, so a
 * zero-padded input must normalise to find — and display as — the real instrument.
 * A non-numeric base ("AAPL", "VOD.L", "BRK.B") is returned unchanged. At least
 * one digit is kept ("0.HK" stays "0.HK").
 */
export function normalizeNumericTicker(symbol: string): string {
  const dot = symbol.indexOf('.');
  const base = dot === -1 ? symbol : symbol.slice(0, dot);
  const suffix = dot === -1 ? '' : symbol.slice(dot);
  if (!/^\d+$/.test(base)) return symbol;
  const stripped = base.replace(/^0+/, '') || '0';
  return stripped + suffix;
}
