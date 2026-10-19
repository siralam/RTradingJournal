import {
  parseCachedStockPrice,
  stockListingSymbol,
  stockPriceCacheKey,
  STOCK_PRICE_CACHE_TTL_SECONDS,
} from './stock-price-cache';
import { parseQuoteVintage } from './providers/market-data-provider.interface';

/**
 * The live-price cache contract. Both halves here exist because a mismatch in
 * this area reads as ABSENT DATA rather than as an error: a divergent key is a
 * silent total miss, and a field the reader does not know about simply
 * evaluates to `undefined` at the call site.
 */
describe('stockPriceCacheKey / TTL', () => {
  it('is the listing-keyed price namespace', () => {
    expect(stockPriceCacheKey('2828.HK')).toBe('price:STOCK:2828.HK');
  });

  it('names a listing by its canonical symbol, falling back to the ticker only for a legacy row', () => {
    expect(
      stockListingSymbol({ ticker: '2828', canonicalSymbol: '2828.HK' }),
    ).toBe('2828.HK');
    expect(stockListingSymbol({ ticker: 'AAPL', canonicalSymbol: null })).toBe(
      'AAPL',
    );
  });

  it('is a 7-day safety TTL, not a freshness gate', () => {
    expect(STOCK_PRICE_CACHE_TTL_SECONDS).toBe(604800);
  });
});

describe('parseCachedStockPrice', () => {
  it('normalises a record written before providerAsOf existed to null', () => {
    // Deploy-day state: the field is ABSENT, not null. Left as `undefined` it
    // would reach `new Date(undefined)` — an Invalid Date whose toISOString()
    // throws — so the two flavours of "unknown" are collapsed at ingress.
    const parsed = parseCachedStockPrice(
      JSON.stringify({
        ticker: 'AAPL',
        price: 100,
        updatedAt: '2026-09-11T20:00:00.000Z',
      }),
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.providerAsOf).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(parsed!, 'providerAsOf')).toBe(
      true,
    );
  });

  it('reads `listing` as null for a record written before the listing key', () => {
    // A null listing is how the provisional-close writer and the refresh
    // cleanup recognise a record that may hold another listing's price.
    const legacy = parseCachedStockPrice(
      JSON.stringify({ ticker: 'SHOP', price: 150 }),
    );
    const current = parseCachedStockPrice(
      JSON.stringify({ ticker: 'SHOP', listing: 'SHOP', price: 110 }),
    );

    expect(legacy!.listing).toBeNull();
    expect(current!.listing).toBe('SHOP');
  });

  it('keeps a real providerAsOf', () => {
    const parsed = parseCachedStockPrice(
      JSON.stringify({
        ticker: 'AAPL',
        providerAsOf: '2026-09-11T20:00:00.000Z',
      }),
    );

    expect(parsed!.providerAsOf).toBe('2026-09-11T20:00:00.000Z');
  });

  it('returns null for malformed JSON (treated as a cache miss)', () => {
    expect(parseCachedStockPrice('{not json')).toBeNull();
  });

  it('returns null when the record has no usable ticker', () => {
    expect(parseCachedStockPrice(JSON.stringify({ price: 1 }))).toBeNull();
    expect(parseCachedStockPrice(JSON.stringify({ ticker: '' }))).toBeNull();
  });

  it('drops non-finite numbers rather than passing NaN through', () => {
    // JSON has no NaN literal, but a hand-written or older record can carry a
    // string where a number belongs.
    const parsed = parseCachedStockPrice(
      JSON.stringify({ ticker: 'AAPL', price: 'oops', previousClose: null }),
    );

    expect(parsed!.price).toBeNull();
    expect(parsed!.previousClose).toBeNull();
  });
});

/**
 * `parseQuoteVintage` is a trust boundary: provider-controlled input on a path
 * that ends at a DB date column. Each rejected case below is a real provider
 * behaviour, not a hypothetical.
 */
describe('parseQuoteVintage', () => {
  const now = new Date('2026-09-12T10:00:00.000Z');
  const nowSec = Math.floor(now.getTime() / 1000);

  it('accepts a real past print time', () => {
    const printedAt = Math.floor(Date.UTC(2026, 8, 11, 20, 0, 0) / 1000);
    expect(parseQuoteVintage(printedAt, now)).toBe(printedAt);
  });

  it('rejects absent / non-numeric / non-finite', () => {
    for (const bad of [
      undefined,
      null,
      'x',
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(parseQuoteVintage(bad, now)).toBeNull();
    }
  });

  it('rejects 0 — Finnhub’s "no trade record" answer, which would date a bar to 1970', () => {
    expect(parseQuoteVintage(0, now)).toBeNull();
    expect(parseQuoteVintage(-1, now)).toBeNull();
  });

  it('rejects the whole implausibly-old class, not just the 0 sentinel', () => {
    // `t: 1` dates a bar to 1970-01-01 exactly as surely as `t: 0` does, and
    // passes a `> 0` check. Bounding only the observed bad value would leave
    // the class it belongs to wide open.
    expect(parseQuoteVintage(1, now)).toBeNull();
    expect(parseQuoteVintage(946684800, now)).toBeNull(); // 2000-01-01
  });

  it('still accepts a vintage days old — a closed market has not printed for days', () => {
    // Freshness is the consumer's call (it knows the session calendar); this
    // boundary only rejects values that cannot be timestamps at all.
    const fourDaysAgo = nowSec - 4 * 24 * 60 * 60;
    expect(parseQuoteVintage(fourDaysAgo, now)).toBe(fourDaysAgo);
  });

  it('accepts a months-old vintage — a suspended or illiquid listing really has not printed', () => {
    // The population ADR-76 exists for sits at the thin end of liquidity. A
    // month-scale bound here would discard their REAL vintage and collapse it
    // into the same null the provider uses for "I have none", making the
    // provisional-close writer skip them permanently.
    const sixMonthsAgo = nowSec - 180 * 24 * 60 * 60;
    expect(parseQuoteVintage(sixMonthsAgo, now)).toBe(sixMonthsAgo);
  });

  it('pins the garbage/old-but-real threshold from both sides', () => {
    // Without a pair straddling the bound, the constant could move by orders of
    // magnitude with every test still green.
    const TEN_YEARS = 10 * 365 * 24 * 60 * 60;
    expect(parseQuoteVintage(nowSec - TEN_YEARS + 86400, now)).not.toBeNull();
    expect(parseQuoteVintage(nowSec - TEN_YEARS - 86400, now)).toBeNull();
  });

  it('rejects a record whose assetType claims a different type', () => {
    // A discriminant, not an observation: the caller hardcodes
    // `assetType: 'STOCK'` on egress, so parsing this with a null discriminant
    // would launder a wrong-shaped record into a STOCK DTO.
    expect(
      parseCachedStockPrice(
        JSON.stringify({ ticker: 'BTC', assetType: 'CRYPTO', price: 1 }),
      ),
    ).toBeNull();
  });

  it('tolerates a record with no assetType at all (written before the field existed)', () => {
    expect(
      parseCachedStockPrice(JSON.stringify({ ticker: 'AAPL', price: 1 })),
    ).not.toBeNull();
  });

  it('rejects a millisecond-scale value instead of silently mis-dating it', () => {
    // The dangerous one: epoch-ms is a perfectly valid number that becomes a
    // year-55850 date rather than an error, so it would file a bar under a
    // nonsense session instead of failing.
    expect(parseQuoteVintage(now.getTime(), now)).toBeNull();
  });

  it('rejects a vintage beyond the clock-skew bound — a print cannot be in the future', () => {
    expect(parseQuoteVintage(nowSec + 6 * 60, now)).toBeNull();
  });

  it('tolerates small provider/our clock skew', () => {
    expect(parseQuoteVintage(nowSec + 60, now)).toBe(nowSec + 60);
  });
});
