import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { RoadmapService } from './roadmap.service';
import { ROADMAP_MAX_ITEMS, roadmapOrderBy } from './roadmap.constants';

type FindManyArgs = Parameters<PrismaService['roadmapItem']['findMany']>[0];

describe('RoadmapService', () => {
  function build() {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { roadmapItem: { findMany } } as unknown as PrismaService;
    return { service: new RoadmapService(prisma), findMany };
  }

  function argsOf(findMany: jest.Mock): NonNullable<FindManyArgs> {
    const calls = findMany.mock.calls as [NonNullable<FindManyArgs>][];
    return calls[0][0];
  }

  it('reads only published, non-deleted items', async () => {
    const { service, findMany } = build();
    await service.getPublishedItems();

    // Both halves matter: unpublished rows are the admin's staging area, and
    // the soft-delete filter is the convention-13 read rule.
    expect(argsOf(findMany).where).toEqual({
      isPublished: true,
      deletedAt: null,
    });
  });

  it('orders by the shared rule so the two read paths cannot disagree', async () => {
    const { service, findMany } = build();
    await service.getPublishedItems();

    expect(argsOf(findMany).orderBy).toEqual(roadmapOrderBy());
    // The createdAt tiebreak is what makes equal sortOrder values render in a
    // stable order rather than whatever Postgres happens to return.
    expect(roadmapOrderBy()).toEqual([
      { sortOrder: 'asc' },
      { createdAt: 'asc' },
    ]);
  });

  it('hands each caller its own order array, so one cannot re-sort the other', () => {
    const first = roadmapOrderBy();
    first.push({ titleEn: 'desc' });

    expect(roadmapOrderBy()).toEqual([
      { sortOrder: 'asc' },
      { createdAt: 'asc' },
    ]);
  });

  it('fetches one past the ceiling so truncation can be detected', async () => {
    const { service, findMany } = build();
    await service.getPublishedItems();

    // Not an off-by-one: a bare `take: MAX` cannot tell a complete roadmap
    // from a cut one, and this endpoint has no next page to reveal the loss.
    expect(argsOf(findMany).take).toBe(ROADMAP_MAX_ITEMS + 1);
  });

  it('serves at most the ceiling and warns loudly when it truncates', async () => {
    const { service, findMany } = build();
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    findMany.mockResolvedValue(
      Array.from({ length: ROADMAP_MAX_ITEMS + 1 }, (_, i) => ({ id: `${i}` })),
    );

    const items = await service.getPublishedItems();

    expect(items).toHaveLength(ROADMAP_MAX_ITEMS);
    // The probe row must never reach the client, and dropping rows silently
    // would leave a page that looks complete and is not.
    expect(items.at(-1)).toEqual({ id: `${ROADMAP_MAX_ITEMS - 1}` });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('does not warn when the roadmap fits', async () => {
    const { service, findMany } = build();
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    findMany.mockResolvedValue(
      Array.from({ length: ROADMAP_MAX_ITEMS }, (_, i) => ({ id: `${i}` })),
    );

    await expect(service.getPublishedItems()).resolves.toHaveLength(
      ROADMAP_MAX_ITEMS,
    );
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('never selects the admin-only columns', async () => {
    const { service, findMany } = build();
    await service.getPublishedItems();

    const select = argsOf(findMany).select as Record<string, boolean>;
    expect(Object.keys(select).sort()).toEqual([
      'descriptionEn',
      'descriptionZhTw',
      'id',
      'timeLabelEn',
      'timeLabelZhTw',
      'titleEn',
      'titleZhTw',
    ]);
    expect(select.sortOrder).toBeUndefined();
    expect(select.isPublished).toBeUndefined();
    expect(select.deletedAt).toBeUndefined();
  });

  it('passes rows through untouched — no language resolved server-side', async () => {
    const { service, findMany } = build();
    const rows = [
      {
        id: 'a',
        timeLabelEn: 'Q4 2026',
        timeLabelZhTw: null,
        titleEn: 'Multi-portfolio',
        titleZhTw: null,
        descriptionEn: 'Line one\nLine two',
        descriptionZhTw: null,
      },
    ];
    findMany.mockResolvedValue(rows);

    // Convention #15: the client picks the language and does the en fallback.
    // A null zh-TW variant must stay null on the wire, not be back-filled
    // with the en text.
    await expect(service.getPublishedItems()).resolves.toEqual(rows);
  });
});
