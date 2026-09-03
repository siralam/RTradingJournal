import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { AdminRoadmapService } from './admin-roadmap.service';
import { ROADMAP_FULL, ROADMAP_REORDER_STALE } from './dto/roadmap.dto';
import {
  ROADMAP_MAX_ITEMS,
  roadmapOrderBy,
} from '../roadmap/roadmap.constants';

type Mocks = {
  findMany: jest.Mock;
  findFirst: jest.Mock;
  create: jest.Mock;
  update: jest.Mock;
  updateMany: jest.Mock;
  findUniqueOrThrow: jest.Mock;
  count: jest.Mock;
};

function build() {
  const item = {
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn().mockResolvedValue({ id: 'live' }),
    create: jest.fn().mockResolvedValue({ id: 'created' }),
    update: jest.fn().mockResolvedValue({ id: 'updated' }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'updated' }),
    count: jest.fn().mockResolvedValue(0),
  } satisfies Mocks;

  // The service composes its reads and writes inside one callback; running it
  // against the same client mirrors Prisma's interactive transaction.
  const transaction = jest.fn((fn: (tx: unknown) => unknown) =>
    fn({ roadmapItem: item }),
  );
  const prisma = {
    roadmapItem: item,
    $transaction: transaction,
  } as unknown as PrismaService;

  return { service: new AdminRoadmapService(prisma), item, transaction };
}

const EN = { title: 'Title', description: 'Body' };

/**
 * Typed extraction of Prisma call arguments — the project convention, and the
 * reason these assertions catch a renamed column instead of silently reading
 * `undefined` off an `any`.
 */
function createData(item: Mocks): Record<string, unknown> {
  const calls = item.create.mock.calls as [Prisma.RoadmapItemCreateArgs][];
  return calls[0][0].data as Record<string, unknown>;
}

function updateArgs(item: Mocks, index = 0): Prisma.RoadmapItemUpdateArgs {
  const calls = item.update.mock.calls as [Prisma.RoadmapItemUpdateArgs][];
  return calls[index][0];
}

/** update()/remove() go through updateMany so the write carries the guard. */
function updateManyArgs(item: Mocks): Prisma.RoadmapItemUpdateManyArgs {
  const calls = item.updateMany.mock.calls as [
    Prisma.RoadmapItemUpdateManyArgs,
  ][];
  return calls[0][0];
}

function guardedData(item: Mocks): Record<string, unknown> {
  return updateManyArgs(item).data as Record<string, unknown>;
}

function findManyArgs(item: Mocks): Prisma.RoadmapItemFindManyArgs {
  const calls = item.findMany.mock.calls as [Prisma.RoadmapItemFindManyArgs][];
  return calls[0][0];
}

describe('AdminRoadmapService.list', () => {
  it('includes unpublished items but never deleted ones', async () => {
    const { service, item } = build();
    await service.list();

    const args = findManyArgs(item);
    // Unpublished rows ARE the point of this list — the admin stages here.
    expect(args.where).toEqual({ deletedAt: null });
    expect(args.orderBy).toEqual(roadmapOrderBy());
  });
});

describe('AdminRoadmapService.create', () => {
  it('appends to the end of the timeline', async () => {
    const { service, item } = build();
    item.findFirst.mockResolvedValue({ sortOrder: 4 });

    await service.create({ en: EN });

    expect(createData(item).sortOrder).toBe(5);
  });

  it('starts an empty roadmap at 0, not at a fabricated offset', async () => {
    const { service, item } = build();
    item.findFirst.mockResolvedValue(null);

    await service.create({ en: EN });

    expect(createData(item).sortOrder).toBe(0);
  });

  it('refuses to create past the ceiling, so reorder can never become impossible', async () => {
    const { service, item } = build();
    item.count.mockResolvedValue(ROADMAP_MAX_ITEMS);

    await expect(service.create({ en: EN })).rejects.toMatchObject({
      response: { errorCode: ROADMAP_FULL },
    });
    expect(item.create).not.toHaveBeenCalled();
  });

  it('allows the item that exactly fills the roadmap', async () => {
    const { service, item } = build();
    item.count.mockResolvedValue(ROADMAP_MAX_ITEMS - 1);

    await service.create({ en: EN });

    expect(item.create).toHaveBeenCalledTimes(1);
  });

  it('counts only LIVE items against the ceiling', async () => {
    const { service, item } = build();
    await service.create({ en: EN });

    const calls = item.count.mock.calls as [{ where: unknown }][];
    // A tombstone must not consume a slot — otherwise deleting an item would
    // not free space and the roadmap would be permanently full.
    expect(calls[0][0].where).toEqual({ deletedAt: null });
  });

  it('defaults to unpublished so a typo is never live first', async () => {
    const { service, item } = build();
    await service.create({ en: EN });

    expect(createData(item).isPublished).toBe(false);
  });

  it('stores blank and missing optional text as null, never as ""', async () => {
    const { service, item } = build();

    await service.create({
      en: { ...EN, timeLabel: '   ' },
      zhTW: { title: '  ', description: '', timeLabel: undefined },
    });

    const data = createData(item);
    // The whole point of the contract: "" must never reach the column, or
    // "translated to nothing" and "not translated" become one state.
    expect(data.timeLabelEn).toBeNull();
    expect(data.timeLabelZhTw).toBeNull();
    expect(data.titleZhTw).toBeNull();
    expect(data.descriptionZhTw).toBeNull();
  });

  it('stores an absent en description as null — a title-only entry', async () => {
    const { service, item } = build();

    // `descriptionEn` is nullable and independently optional: the entry is a
    // headline with no body. Storing "" here instead would put the column
    // back into the two-spellings-for-absent state the CHECK forbids.
    await service.create({ en: { title: 'Headline only' } });
    expect(createData(item).descriptionEn).toBeNull();

    const blank = build();
    await blank.service.create({
      en: { title: 'Headline only', description: '  ' },
    });
    expect(createData(blank.item).descriptionEn).toBeNull();
  });

  it('trims stored text', async () => {
    const { service, item } = build();
    await service.create({
      en: { title: '  Padded  ', description: ' Body ', timeLabel: ' Q4 ' },
    });

    const data = createData(item);
    expect(data.titleEn).toBe('Padded');
    expect(data.descriptionEn).toBe('Body');
    expect(data.timeLabelEn).toBe('Q4');
  });
});

describe('AdminRoadmapService.update', () => {
  it('leaves an OMITTED language variant completely untouched', async () => {
    const { service, item } = build();

    await service.update('id-1', { en: EN });

    const data = guardedData(item);
    // Omitting is not clearing: the zh-TW keys must be absent from the
    // payload, not present-and-null.
    expect(Object.keys(data)).toEqual([
      'timeLabelEn',
      'titleEn',
      'descriptionEn',
    ]);
  });

  it('CLEARS a translation on an explicit zhTW:null', async () => {
    const { service, item } = build();

    await service.update('id-1', { zhTW: null });

    const data = guardedData(item);
    // Present-and-null, not absent: this write must actually reach the row.
    expect(data.titleZhTw).toBeNull();
    expect(data.descriptionZhTw).toBeNull();
    expect(data.timeLabelZhTw).toBeNull();
  });

  it('REPLACES a translation when an object is sent', async () => {
    const { service, item } = build();

    await service.update('id-1', {
      zhTW: { title: '新標題', description: '新內文' },
    });

    const data = guardedData(item);
    expect(data.titleZhTw).toBe('新標題');
    // A replacement that omits the time label clears that one field, which is
    // the same rule applied one level down.
    expect(data.timeLabelZhTw).toBeNull();
  });

  it('treats isPublished false as a real value, not as absent', async () => {
    const { service, item } = build();

    await service.update('id-1', { isPublished: false });

    // A `?? undefined` here would make unpublishing impossible.
    expect(guardedData(item).isPublished).toBe(false);
  });

  it('omits isPublished entirely when it was not sent', async () => {
    const { service, item } = build();
    await service.update('id-1', { en: EN });

    expect(guardedData(item)).not.toHaveProperty('isPublished');
  });

  it('404s for a soft-deleted item', async () => {
    const { service, item } = build();
    item.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.update('gone', { en: EN })).rejects.toThrow(
      NotFoundException,
    );
    expect(item.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('AdminRoadmapService.remove', () => {
  it('guards the WRITE itself with deletedAt:null, not a prior read', async () => {
    const { service, item } = build();
    await service.remove('id-1');

    // A check-then-update pair does not survive READ COMMITTED: the read
    // takes no lock, so a concurrent delete between the two would let the
    // write revive a tombstone. Matching zero rows is what makes the 404 true.
    expect(updateManyArgs(item).where).toEqual({
      id: 'id-1',
      deletedAt: null,
    });
  });

  it('soft-deletes rather than issuing a DELETE', async () => {
    const { service, item } = build();
    await service.remove('id-1');

    expect(guardedData(item).deletedAt).toBeInstanceOf(Date);
  });

  it('404s when the item is already deleted', async () => {
    const { service, item } = build();
    item.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.remove('gone')).rejects.toThrow(NotFoundException);
  });
});

describe('AdminRoadmapService.reorder', () => {
  function withLive(ids: string[]) {
    const built = build();
    built.item.findMany.mockResolvedValue(ids.map((id) => ({ id })));
    return built;
  }

  it('assigns 0..n-1 from the caller order, writing in canonical id order', async () => {
    const { service, item } = withLive(['a', 'b', 'c']);

    await service.reorder({ ids: ['c', 'a', 'b'] });

    const written = item.update.mock.calls.map((_call, index) => {
      const args = updateArgs(item, index);
      return [args.where.id, (args.data as { sortOrder: number }).sortOrder];
    });
    // The VALUES come from the caller's positions; the WRITE ORDER is sorted
    // by id so two concurrent reorders take row locks in the same sequence
    // and queue instead of deadlocking.
    expect(written).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 0],
    ]);
  });

  it.each([
    ['a MISSING id would silently drop an item from the order', ['a', 'b']],
    [
      'an EXTRA id means the caller is working from a dead list',
      ['a', 'b', 'c', 'd'],
    ],
    ['a DUPLICATE id would leave one item unordered', ['a', 'b', 'b']],
  ])('rejects a stale set — %s', async (_why, ids) => {
    const { service, item } = withLive(['a', 'b', 'c']);

    await expect(service.reorder({ ids })).rejects.toThrow(BadRequestException);
    // Nothing may be written: a partial reorder is an ordering the admin
    // never chose.
    expect(item.update).not.toHaveBeenCalled();
  });

  it('carries the machine-readable code the client switches on', async () => {
    const { service } = withLive(['a']);

    await expect(service.reorder({ ids: ['zzz'] })).rejects.toMatchObject({
      response: { errorCode: ROADMAP_REORDER_STALE },
    });
  });

  it('returns the fresh list so the client resyncs in one round trip', async () => {
    const { service, item } = withLive(['a']);
    const fresh = [{ id: 'a', sortOrder: 0 }];
    item.findMany.mockResolvedValueOnce([{ id: 'a' }]).mockResolvedValue(fresh);

    await expect(service.reorder({ ids: ['a'] })).resolves.toBe(fresh);
  });

  it('does the whole thing inside one transaction', async () => {
    const { service, transaction } = withLive(['a']);
    await service.reorder({ ids: ['a'] });

    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
