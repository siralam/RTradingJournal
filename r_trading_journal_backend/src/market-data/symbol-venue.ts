import { EXCHANGE_SEED } from './exchanges.seed';

/**
 * Venue classification for canonical symbols (rules below).
 *
 * Finnhub's US notation uses a dot for SHARE CLASSES ("BRK.B", "MKC.V"), the
 * same separator every other venue uses for its exchange suffix ("VOD.L",
 * "700.HK"). The string alone cannot always tell the two apart, so venue
 * resolution is layered:
 *   1. The stored venue (`StockAsset.exchangeId` / `Position.exchangeId`) is
 *      AUTHORITATIVE where known — the US enumeration writes
 *      `exchangeId = US` for every US listing including dotted class shares.
 *   2. String fallback: a dot whose suffix is NOT a seeded exchange code and
 *      is a single letter is a US class share (`isUsClassShareSymbol`). The
 *      seed mirrors Finnhub's full published exchange-code list, so "not a
 *      seeded code" genuinely means "not a venue suffix". Every single-letter
 *      seeded code (`F`, `L`, `T`, `V`) collides with a possible class-share
 *      letter and only layer 1 can disambiguate it; `V` is the one with a
 *      known real instrument ("MKC.V" is NYSE, not TSX Venture).
 *
 * Deliberately scoped to CLASS shares (single-letter suffix): US preferred
 * shares ("BML.PRG") use multi-letter suffixes with a different Yahoo mapping
 * and stay unsupported (dropped at search, exactly as before).
 *
 * Rejected: treating ANY unrecognized dot-suffix as US. A future venue's suffix
 * would be silently mis-filed as a US listing, so the rule only covers what the
 * string can prove.
 *
 * Known residuals:
 *  - A `V`-collision class share ("MKC.V") whose backfill row went EXHAUSTED
 *    before the venue was corrected is never re-claimed by the daily backfill
 *    cadence (`latestFilled` is null, so it fails the `< yesterday` test). It
 *    heals only on re-prime (position create / cache self-heal).
 *  - A US class share and a real TSX-Venture listing with the same `X.V` string
 *    cannot both exist (`canonicalSymbol` is globally UNIQUE). The enumeration
 *    reconciliation biases such a row to US, as the venue-authoritative rule says.
 */

const SEEDED_EXCHANGE_CODES: ReadonlySet<string> = new Set(
  EXCHANGE_SEED.map((e) => e.exchangeCode.toUpperCase()),
);

/**
 * True if `symbol`'s dot-suffix is a US share class rather than a venue:
 * a SINGLE letter that is not a seeded exchange code ("BRK.B" → true,
 * "MKC.V" → false — `V` is TSX Venture's code, needs the stored venue,
 * "VOD.L" → false, "AAPL" → false).
 */
export function isUsClassShareSymbol(symbol: string): boolean {
  const dotIndex = symbol.lastIndexOf('.');
  if (dotIndex === -1) return false;
  const suffix = symbol.slice(dotIndex + 1).toUpperCase();
  return suffix.length === 1 && !SEEDED_EXCHANGE_CODES.has(suffix);
}

/**
 * Quote-provider routing: Finnhub serves US listings (its free tier rejects
 * non-US quotes), Yahoo serves the rest. The stored venue wins when known;
 * otherwise fall back to the string: no dot ⇒ US, a class-share dot ⇒ US
 * (Finnhub's own notation IS "BRK.B"), a venue dot ⇒ Yahoo. A null/undefined
 * canonical symbol keeps the legacy assumption of US/Finnhub (pre-resolution
 * rows are mostly US).
 */
export function usesFinnhubQuote(
  canonicalSymbol: string | null | undefined,
  exchangeCode?: string | null,
): boolean {
  if (exchangeCode) return exchangeCode.toUpperCase() === 'US';
  if (!canonicalSymbol) return true;
  if (!canonicalSymbol.includes('.')) return true;
  return isUsClassShareSymbol(canonicalSymbol);
}

/**
 * Yahoo's notation for a US class share is dash-joined ("BRK-B"). Applied
 * only to symbols already known (by venue or by string) to be US class
 * shares — never to venue suffixes.
 */
export function usClassShareDashForm(symbol: string): string {
  return symbol.replace(/\./g, '-');
}

/**
 * True if `symbol` has a dot suffix that IS a seeded venue code — the case
 * where the string reads as a foreign listing and only the stored venue can
 * reveal a US class share ("MKC.V"). Used by the historical backfiller to
 * decide when a StockAsset venue lookup is worth making.
 */
export function hasVenueSuffix(symbol: string): boolean {
  const dotIndex = symbol.lastIndexOf('.');
  if (dotIndex === -1) return false;
  return SEEDED_EXCHANGE_CODES.has(symbol.slice(dotIndex + 1).toUpperCase());
}
