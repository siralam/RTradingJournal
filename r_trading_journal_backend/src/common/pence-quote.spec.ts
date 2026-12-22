import * as fs from 'fs';
import * as path from 'path';
import {
  isPenceQuote,
  normalizeQuoteCurrency,
  PENCE_PER_POUND,
} from './pence-quote';

/**
 * The pence-detection rules are deliberately asymmetric and a silent 100×
 * error hides behind every one of them: `GBp` must match case-SENSITIVELY
 * (uppercased it IS the pounds code), `GBX` is unambiguous in any casing,
 * and real pounds must never be flagged as pence.
 */
describe('pence-quote', () => {
  it('flags the provider pence spellings', () => {
    expect(isPenceQuote('GBp')).toBe(true); // Yahoo's label
    expect(isPenceQuote('GBX')).toBe(true);
    expect(isPenceQuote('gbx')).toBe(true);
  });

  it('does NOT flag real pounds — including casings that collide with GBp uppercased', () => {
    expect(isPenceQuote('GBP')).toBe(false);
    expect(isPenceQuote('gbp')).toBe(false);
    expect(isPenceQuote('Gbp')).toBe(false);
  });

  it('does NOT flag other currencies or absent values', () => {
    expect(isPenceQuote('USD')).toBe(false);
    expect(isPenceQuote(null)).toBe(false);
    expect(isPenceQuote(undefined)).toBe(false);
    expect(isPenceQuote('')).toBe(false);
  });

  it('normalizes the label to GBP and leaves everything else untouched', () => {
    expect(normalizeQuoteCurrency('GBp')).toBe('GBP');
    expect(normalizeQuoteCurrency('GBX')).toBe('GBP');
    expect(normalizeQuoteCurrency('GBP')).toBe('GBP');
    expect(normalizeQuoteCurrency('USD')).toBe('USD');
    expect(normalizeQuoteCurrency(null)).toBeNull();
  });

  it('the pound is exactly 100 pence', () => {
    expect(PENCE_PER_POUND).toBe(100);
  });
});

/**
 * Structural guard for the exactly-once ÷100 invariant ("automate invariants,
 * don't rely on memory"): pence PRICES may be divided at exactly TWO ingress
 * boundaries — the Yahoo provider (provider data) and the import row-validator
 * (user-declared pence tokens). Any new file consuming PENCE_PER_POUND is a
 * potential second division of an already-normalized value (a silent 100×
 * error) and must be a conscious, reviewed decision: if legitimate, add it to
 * the allow-list below WITH a comment explaining why it cannot double-divide.
 */
describe('exactly-once division guard', () => {
  it('only the blessed ingress files reference PENCE_PER_POUND', () => {
    const srcRoot = path.resolve(__dirname, '..');
    const allowed = new Set([
      'common/pence-quote.ts',
      'common/pence-quote.spec.ts',
      'market-data/providers/yahoo.provider.ts', // provider-data ingress
      'import/parsing/row-validator.ts', // user pence-token ingress
      'broker-sync/ibkr/ibkr-flex-xml.parser.ts', // raw IBKR XML ingress (normalizes to GBP once)
    ]);

    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith('.ts')) {
          const rel = path.relative(srcRoot, full).split(path.sep).join('/');
          if (allowed.has(rel)) continue;
          if (fs.readFileSync(full, 'utf8').includes('PENCE_PER_POUND')) {
            offenders.push(rel);
          }
        }
      }
    };
    walk(srcRoot);

    expect(offenders).toEqual([]);
  });
});
