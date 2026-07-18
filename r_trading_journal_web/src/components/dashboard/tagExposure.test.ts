import { describe, it, expect } from 'vitest';
import { Decimal } from '../../utils/decimal';
import type { Tag } from '../../types';
import { computeTagExposure, type TagExposureInput } from './tagExposure';

const D = (v: string) => new Decimal(v);

function tag(id: string, name: string): Tag {
  return { id, name, color: '#3b82f6', createdAt: '2026-01-01T00:00:00Z' };
}

function pos(
  tags: string[],
  marketValueInBase: string,
  percentOfNav: string,
): TagExposureInput {
  return {
    tags,
    marketValueInBase: D(marketValueInBase),
    percentOfNav: D(percentOfNav),
  };
}

/** Unwraps the non-null result for the complete-data tests. */
function rowsOf(
  positions: TagExposureInput[],
): NonNullable<ReturnType<typeof computeTagExposure>> {
  const rows = computeTagExposure(positions, TAGS);
  if (rows === null) throw new Error('expected complete exposure rows');
  return rows;
}

const TAGS = [tag('t1', 'AI'), tag('t2', 'HODL'), tag('t3', 'Mid')];

describe('computeTagExposure', () => {
  it('groups overlapping multi-tag positions and sums value / % / count per tag', () => {
    const rows = rowsOf([
      pos(['t1'], '1000', '10'),
      pos(['t1', 't2'], '500', '5'),
      pos(['t2'], '250', '2.5'),
    ]);
    expect(rows.map((r) => r.tag.id)).toEqual(['t1', 't2']);
    const [ai, hodl] = rows;
    expect(ai.value.toString()).toBe('1500');
    expect(ai.percentOfNav.toString()).toBe('15');
    expect(ai.positionCount).toBe(2);
    // The multi-tag position counts again under HODL — rows overlap.
    expect(hodl.value.toString()).toBe('750');
    expect(hodl.percentOfNav.toString()).toBe('7.5');
    expect(hodl.positionCount).toBe(2);
  });

  it('sorts by exposure descending and scales bars against the largest tag', () => {
    const rows = rowsOf([pos(['t2'], '200', '2'), pos(['t1'], '800', '8')]);
    expect(rows.map((r) => r.tag.name)).toEqual(['AI', 'HODL']);
    expect(rows[0].barFraction).toBe(1);
    expect(rows[1].barFraction).toBeCloseTo(0.25);
  });

  it('omits untagged positions and references to unknown (e.g. deleted) tags', () => {
    const rows = rowsOf([
      pos([], '9999', '99'),
      pos(['ghost'], '9999', '99'),
      pos(['t3'], '100', '1'),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].tag.id).toBe('t3');
  });

  it('returns an empty list when nothing is tagged', () => {
    expect(computeTagExposure([pos([], '100', '1')], TAGS)).toEqual([]);
    expect(computeTagExposure([], TAGS)).toEqual([]);
  });

  it('degrades bars to empty when the largest exposure is non-positive (all-short tags)', () => {
    const rows = rowsOf([pos(['t1'], '-500', '-5'), pos(['t2'], '-100', '-1')]);
    // Least-negative first (descending), every bar collapses to 0.
    expect(rows.map((r) => r.tag.id)).toEqual(['t2', 't1']);
    expect(rows.every((r) => r.barFraction === 0)).toBe(true);
  });

  it('returns null when any position is missing its mark-to-market value (live-price gap)', () => {
    const gapPos: TagExposureInput = {
      tags: ['t1'],
      marketValueInBase: null,
      percentOfNav: null,
    };
    // Even an UNTAGGED gap position nulls the whole computation — %NAV is
    // withheld on every row while the NAV denominator is unknowable.
    const untaggedGap: TagExposureInput = {
      tags: [],
      marketValueInBase: null,
      percentOfNav: null,
    };
    expect(computeTagExposure([gapPos, pos(['t2'], '100', '1')], TAGS)).toBe(
      null,
    );
    expect(
      computeTagExposure([untaggedGap, pos(['t2'], '100', '1')], TAGS),
    ).toBe(null);
  });

  it('breaks exposure ties by tag name for a stable order', () => {
    const rows = rowsOf([pos(['t3'], '100', '1'), pos(['t1'], '100', '1')]);
    expect(rows.map((r) => r.tag.name)).toEqual(['AI', 'Mid']);
  });
});
