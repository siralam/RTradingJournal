import type { AdminRoadmapItem } from '../types';

/**
 * Moves one item and returns the resulting FULL id order, or `null` when the
 * move would run off either end.
 *
 * Returns the whole order because that is what the endpoint takes: a full-set
 * reorder is one atomic write, and it is what lets the server notice that
 * this tab is working from a list that changed elsewhere. Returning `null`
 * rather than clamping matters too — a clamped result would silently send an
 * order the admin never asked for, and the server would accept it.
 *
 * Lives in its own module rather than beside the tab so the pure logic can be
 * tested without rendering, and so the component file exports only components.
 */
export function reorderedIds(
  items: AdminRoadmapItem[],
  index: number,
  direction: -1 | 1,
): string[] | null {
  const target = index + direction;
  if (target < 0 || target >= items.length) return null;
  const ids = items.map((item) => item.id);
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return ids;
}
