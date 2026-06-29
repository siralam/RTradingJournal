import { Decimal } from '@prisma/client/runtime/library';
import { buildTotalReturnFactor, DividendLike } from './total-return';

const D = (v: string | number) => new Decimal(v);

/** A nearest-prior raw-close resolver from an explicit day→close map. */
function priceAtFrom(
  closes: ReadonlyArray<{ day: string; close: number }>,
): (day: string) => Decimal | null {
  const sorted = [...closes].sort((a, b) => (a.day < b.day ? -1 : 1));
  return (day: string) => {
    let v: Decimal | null = null;
    for (const c of sorted) {
      if (c.day <= day) v = D(c.close);
      else break;
    }
    return v;
  };
}

describe('buildTotalReturnFactor', () => {
  it('reinvests each dividend at its ex-date prior close, compounding across the window', () => {
    // Hand-worked: a $2 dividend ex 01-05 (prior close 01-04 = 100 → +2%) and a
    // $3 dividend ex 01-10 (prior close 01-09 = 110 → +3/110), compounded.
    const dividends: DividendLike[] = [
      { exDay: '2026-01-05', amount: D(2) },
      { exDay: '2026-01-10', amount: D(3) },
    ];
    const priceAt = priceAtFrom([
      { day: '2026-01-04', close: 100 },
      { day: '2026-01-09', close: 110 },
    ]);
    const { factorAt, skipped } = buildTotalReturnFactor(
      dividends,
      priceAt,
      '2026-01-01',
    );

    expect(skipped).toBe(0);
    // Before any ex-date: factor 1.
    expect(factorAt('2026-01-04').toString()).toBe('1');
    // On/after the first ex-date: 1 + 2/100 = 1.02.
    expect(factorAt('2026-01-05').toString()).toBe('1.02');
    expect(factorAt('2026-01-09').toString()).toBe('1.02');
    // After both: 1.02 × (1 + 3/110) = (51/50)×(113/110) = 5763/5500.
    expect(factorAt('2026-01-10').toFixed(6)).toBe('1.047818');
    // A later day carries the same accumulated factor (no new ex-date).
    expect(factorAt('2026-01-31').toFixed(6)).toBe('1.047818');
  });

  it('excludes a dividend on the re-base anchor day (half-open (afterDay, …])', () => {
    const priceAt = priceAtFrom([{ day: '2025-12-31', close: 100 }]);
    const { factorAt } = buildTotalReturnFactor(
      [{ exDay: '2026-01-01', amount: D(5) }],
      priceAt,
      '2026-01-01',
    );
    // The dividend lands on the anchor → part of the baseline → factor stays 1.
    expect(factorAt('2026-01-31').toString()).toBe('1');
  });

  it('skips a dividend whose prior close is unknown — never fabricates a yield', () => {
    // priceAt returns null everywhere (no close before the ex-date).
    const { factorAt, skipped } = buildTotalReturnFactor(
      [{ exDay: '2026-01-05', amount: D(2) }],
      () => null,
      '2026-01-01',
    );
    expect(skipped).toBe(1);
    expect(factorAt('2026-01-31').toString()).toBe('1');
  });

  it('skips a dividend whose prior close is <= 0 (broken fact row), never divides by 0', () => {
    const priceAt = priceAtFrom([{ day: '2026-01-04', close: 0 }]);
    const { factorAt, skipped } = buildTotalReturnFactor(
      [{ exDay: '2026-01-05', amount: D(2) }],
      priceAt,
      '2026-01-01',
    );
    expect(skipped).toBe(1);
    expect(factorAt('2026-01-31').toString()).toBe('1');
  });

  it('uses the nearest-prior close across a weekend ex-date (Monday → Friday close)', () => {
    // ex-date Monday 2026-01-05; prior calendar day Sunday 01-04 has no close,
    // so the nearest-prior resolver carries Friday 01-02's close (100) → +2%.
    const priceAt = priceAtFrom([{ day: '2026-01-02', close: 100 }]);
    const { factorAt, skipped } = buildTotalReturnFactor(
      [{ exDay: '2026-01-05', amount: D(2) }],
      priceAt,
      '2026-01-01',
    );
    expect(skipped).toBe(0);
    expect(factorAt('2026-01-05').toString()).toBe('1.02');
  });
});
