/**
 * LSE pence quotation-unit handling (GBp/GBX → GBP).
 *
 * The London Stock Exchange quotes most equities in **pence sterling** —
 * providers label the quote currency `"GBp"` (Yahoo) or `"GBX"` (the other
 * common spelling). GBp is NOT a currency: it is a quotation unit fixed at
 * exactly 100 per GBP, so the app comprehends it at the ingress boundary and
 * never stores it — every pence price is divided by `PENCE_PER_POUND` inside
 * `YahooProvider` (the single price choke point; Finnhub's free tier cannot
 * quote non-US symbols, so no pence *price* can enter anywhere else), and
 * every provider-reported currency LABEL is collapsed to `GBP` before it can
 * reach a cache or the `StockAsset`/`Exchange` masters.
 *
 * The detection is per-response provider metadata, NEVER a `.L` suffix
 * heuristic — the LSE also hosts GBP-, USD- and EUR-quoted listings.
 *
 * Matching is deliberately asymmetric: `GBp` must match case-SENSITIVELY
 * (uppercased it is indistinguishable from real pounds, `GBP`), while `GBX`
 * is unambiguous in any casing. Because of that collision, everything the
 * app CONTROLS prefers GBX as the pence marker (the AI-extraction prompt
 * instructs the model to emit GBX, never GBp) — `GBp` is accepted only
 * because brokers/providers write it. Accepted residual: a pence value the
 * SOURCE labelled all-caps `GBP` is indistinguishable from pounds and stages
 * unscaled; the import preview is the human catch.
 *
 * Scope is deliberately sterling-only: other minor-unit labels (ZAc, ILA)
 * belong to currencies outside SUPPORTED_CURRENCIES, so they are rejected
 * upstream rather than normalized here.
 */
export const PENCE_PER_POUND = 100;

export function isPenceQuote(currency: string | null | undefined): boolean {
  return currency === 'GBp' || currency?.toUpperCase() === 'GBX';
}

/** Provider-reported quote currency with the pence unit collapsed to GBP. */
export function normalizeQuoteCurrency(currency: string | null): string | null {
  return isPenceQuote(currency) ? 'GBP' : currency;
}
