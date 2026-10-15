import type { Tag } from '../../types';

/**
 * The tag picks that should still filter the list.
 *
 * A pick only filters while its chip is shown. A picked tag can lose its chip
 * (it was deleted, or on the open tab its last open position closed). If the
 * pick kept filtering, the list would stay narrowed with no chip to turn it
 * off. Positions keep a deleted tag's id, so the filter would still match it.
 *
 * `offered` is the list of chips shown. While it is still loading
 * (`undefined`), every pick is kept. The result is sorted, so the same picks
 * made in any click order give the same value (and one shared cache entry).
 */
export function appliedTagPicks(
  picks: string[],
  offered: Tag[] | undefined,
): string[] {
  const kept = offered
    ? picks.filter((id) => offered.some((tag) => tag.id === id))
    : picks;
  return [...kept].sort();
}
