import { describe, expect, it } from 'vitest';
import { reorderedIds } from './roadmapReorder';
import { isStaleReorder, roadmapErrorKey } from './roadmapErrors';
import { ApiError } from '@/utils/api';
import type { AdminRoadmapItem } from '../types';

function itemsWithIds(ids: string[]): AdminRoadmapItem[] {
  return ids.map((id, index) => ({
    id,
    timeLabelEn: null,
    timeLabelZhTw: null,
    titleEn: id.toUpperCase(),
    titleZhTw: null,
    descriptionEn: 'body',
    descriptionZhTw: null,
    sortOrder: index,
    isPublished: true,
    createdAt: '2026-09-02T00:00:00.000Z',
    updatedAt: '2026-09-02T00:00:00.000Z',
  }));
}

describe('reorderedIds', () => {
  const items = itemsWithIds(['a', 'b', 'c']);

  it('swaps an item upward', () => {
    expect(reorderedIds(items, 1, -1)).toEqual(['b', 'a', 'c']);
  });

  it('swaps an item downward', () => {
    expect(reorderedIds(items, 1, 1)).toEqual(['a', 'c', 'b']);
  });

  it('returns null at the top and bottom rather than a bad order', () => {
    // The buttons are disabled at the ends, so this is belt and braces — but
    // a clamped-into-range result would silently send an order the admin
    // never asked for, which the server would happily accept.
    expect(reorderedIds(items, 0, -1)).toBeNull();
    expect(reorderedIds(items, 2, 1)).toBeNull();
  });

  it('returns the WHOLE order, not just the moved pair', () => {
    // The endpoint takes a full set and validates it against the live one;
    // sending a partial list is how a stale tab drops an item out of the
    // ordering entirely.
    const result = reorderedIds(itemsWithIds(['a', 'b', 'c', 'd']), 3, -1);
    expect(result).toHaveLength(4);
    expect([...(result ?? [])].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not mutate the items it was given', () => {
    const source = itemsWithIds(['a', 'b', 'c']);
    reorderedIds(source, 0, 1);
    expect(source.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('roadmapErrorKey / isStaleReorder', () => {
  // The reason these exist: the first version of this logic read
  // `error.data.errorCode`, which is not a property ApiError has. It
  // type-checked, returned undefined for every input, and left the whole
  // stale-recovery path dead — invisible to a happy-path browser test.
  function apiError(status: number, body: unknown) {
    return new ApiError(status, 'server text, not for display', body);
  }

  it('recognises the codes the contract defines', () => {
    expect(roadmapErrorKey(apiError(400, { errorCode: 'ROADMAP_FULL' }))).toBe(
      'admin.roadmapFull',
    );
    expect(
      roadmapErrorKey(apiError(400, { errorCode: 'ROADMAP_REORDER_STALE' })),
    ).toBe('admin.roadmapReorderStale');
  });

  it('falls back to a generic translated key, never the server message', () => {
    expect(roadmapErrorKey(apiError(500, { message: 'boom' }))).toBe(
      'admin.roadmapSaveFailed',
    );
    expect(roadmapErrorKey(new Error('plain'))).toBe('admin.roadmapSaveFailed');
    expect(roadmapErrorKey(undefined)).toBe('admin.roadmapSaveFailed');
  });

  it('detects the stale reorder, and only that', () => {
    expect(
      isStaleReorder(apiError(400, { errorCode: 'ROADMAP_REORDER_STALE' })),
    ).toBe(true);
    expect(isStaleReorder(apiError(400, { errorCode: 'ROADMAP_FULL' }))).toBe(
      false,
    );
    expect(isStaleReorder(new Error('plain'))).toBe(false);
  });
});
