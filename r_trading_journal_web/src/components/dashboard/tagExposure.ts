import type { OpenPosition, Tag } from '../../types';
import { Decimal, ZERO } from '../../utils/decimal';

/** The slice of an open position this computation actually reads. */
export type TagExposureInput = Pick<
  OpenPosition,
  'tags' | 'marketValueInBase' | 'percentOfNav'
>;

export interface TagExposureRow {
  tag: Tag;
  /** Number of open positions carrying this tag. */
  positionCount: number;
  /** Σ marketValueInBase of those positions (base currency). */
  value: Decimal;
  /** Σ per-position percentOfNav (already ×100 server-side). */
  percentOfNav: Decimal;
  /**
   * Bar width relative to the largest tag (0..1, display-only number —
   * it feeds a CSS width, not arithmetic).
   */
  barFraction: number;
}

/**
 * Group open positions' base-currency exposure by tag, per the dashboard
 * spec (Dashboard.html "Exposure by tag"): a position can carry multiple
 * tags, so each tag sums every position holding it — rows overlap and
 * deliberately do NOT sum to NAV. Untagged positions are omitted (owner's
 * choice), as are references to tags missing from `tags` (e.g. deleted).
 * Rows sort by exposure descending; bars scale against the largest row.
 *
 * Both money and percent come from the same /positions/open response
 * (FX conversion and the NAV divisor are server-side), so the columns are
 * internally consistent — no client-side FX or NAV math happens here.
 *
 * Returns `null` when any open position is missing its mark-to-market value
 * (live price gap — the server serves null, never a fabricated 0). A tag sum
 * over a null row would silently understate that tag, and `percentOfNav` is
 * null on every row in that state anyway (partial NAV is never served), so
 * the card shows its unavailable state instead of wrong numbers.
 */
export function computeTagExposure(
  positions: readonly TagExposureInput[],
  tags: Tag[],
): TagExposureRow[] | null {
  if (
    positions.some(
      (p) => p.marketValueInBase === null || p.percentOfNav === null,
    )
  ) {
    return null;
  }
  const tagById = new Map(tags.map((tag) => [tag.id, tag]));
  const byTag = new Map<
    string,
    { tag: Tag; positionCount: number; value: Decimal; percentOfNav: Decimal }
  >();

  for (const position of positions) {
    const { marketValueInBase, percentOfNav } = position;
    // Unreachable after the completeness guard above — narrows the types.
    if (marketValueInBase === null || percentOfNav === null) continue;
    for (const tagId of position.tags) {
      const tag = tagById.get(tagId);
      if (!tag) continue;
      const row = byTag.get(tagId) ?? {
        tag,
        positionCount: 0,
        value: ZERO,
        percentOfNav: ZERO,
      };
      row.positionCount += 1;
      row.value = row.value.plus(marketValueInBase);
      row.percentOfNav = row.percentOfNav.plus(percentOfNav);
      byTag.set(tagId, row);
    }
  }

  const rows = [...byTag.values()].sort((a, b) => {
    const byValue = b.value.comparedTo(a.value);
    return byValue !== 0 ? byValue : a.tag.name.localeCompare(b.tag.name);
  });

  // Largest row defines full width. A non-positive max (all-short tags)
  // degrades every bar to the empty-track sliver rather than dividing by ≤0.
  const maxValue = rows.length > 0 ? rows[0].value : ZERO;
  return rows.map((row) => ({
    ...row,
    barFraction: maxValue.gt(0) ? row.value.div(maxValue).toNumber() : 0,
  }));
}
