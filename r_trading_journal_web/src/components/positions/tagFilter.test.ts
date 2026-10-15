import { describe, it, expect } from 'vitest';
import type { Tag } from '../../types';
import { appliedTagPicks } from './tagFilter';

const tag = (id: string): Tag => ({
  id,
  name: id,
  color: '#000000',
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('appliedTagPicks', () => {
  it('drops a pick whose chip is no longer shown (e.g. a deleted tag)', () => {
    expect(appliedTagPicks(['a', 'gone'], [tag('a'), tag('b')])).toEqual(['a']);
  });

  it('keeps every pick while the chip list is still loading', () => {
    expect(appliedTagPicks(['b', 'a'], undefined)).toEqual(['a', 'b']);
  });

  it('gives the same result for the same picks in any click order', () => {
    const offered = [tag('a'), tag('b')];
    expect(appliedTagPicks(['b', 'a'], offered)).toEqual(
      appliedTagPicks(['a', 'b'], offered),
    );
  });

  it('no picks → no filter', () => {
    expect(appliedTagPicks([], [tag('a')])).toEqual([]);
  });
});
