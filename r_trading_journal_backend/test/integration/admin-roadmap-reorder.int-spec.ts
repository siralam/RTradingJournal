import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AdminRoadmapService } from '../../src/admin/admin-roadmap.service';
import { ROADMAP_REORDER_STALE } from '../../src/admin/dto/roadmap.dto';
import { createIntegrationPrisma } from './harness';

/**
 * Reorder against a REAL database.
 *
 * The unit spec proves the service issues the right calls against a mock,
 * which can say nothing about what the database ends up holding. These cases
 * assert the persisted state instead: that a valid reorder renumbers every
 * row, and that a stale set leaves the stored order completely untouched.
 *
 * Note what is NOT proven here: every stale-set case is rejected BEFORE the
 * write loop begins, so no test exercises a failure partway through the N
 * updates. The loop's rollback rests on `$transaction` alone.
 *
 * The DB CHECK constraint (`roadmap_items_blank_is_null_check`) is exercised
 * here for the same reason: it is invisible to every unit test, and it is the
 * backstop for the contract that "absent" is always null and never "".
 */
describe('AdminRoadmapService.reorder (integration)', () => {
  let prisma: PrismaService;
  let service: AdminRoadmapService;

  beforeAll(() => {
    prisma = createIntegrationPrisma();
    service = new AdminRoadmapService(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Admin content is not user-scoped, so specs share one table — clear it
    // rather than seeding an account.
    await prisma.roadmapItem.deleteMany({});
  });

  async function seedItems(titles: string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const [index, title] of titles.entries()) {
      const created = await prisma.roadmapItem.create({
        data: {
          titleEn: title,
          descriptionEn: `${title} body`,
          sortOrder: index,
        },
        select: { id: true },
      });
      ids.push(created.id);
    }
    return ids;
  }

  async function currentOrder(): Promise<string[]> {
    const rows = await prisma.roadmapItem.findMany({
      where: { deletedAt: null },
      orderBy: { sortOrder: 'asc' },
      select: { titleEn: true },
    });
    return rows.map((row) => row.titleEn);
  }

  it('persists the new order and renumbers from 0', async () => {
    const [a, b, c] = await seedItems(['A', 'B', 'C']);

    const returned = await service.reorder({ ids: [c, a, b] });

    await expect(currentOrder()).resolves.toEqual(['C', 'A', 'B']);
    // The response is the fresh list, so the client needs no follow-up GET.
    expect(returned.map((item) => item.sortOrder)).toEqual([0, 1, 2]);
    expect(returned.map((item) => item.titleEn)).toEqual(['C', 'A', 'B']);
  });

  it.each([
    ['a missing id', (ids: string[]) => ids.slice(0, 2)],
    ['a duplicated id', (ids: string[]) => [ids[0], ids[1], ids[1]]],
    ['an unknown extra id', (ids: string[]) => [...ids, 'not-a-real-id']],
  ])('writes NOTHING when the set is stale — %s', async (_label, mangle) => {
    const ids = await seedItems(['A', 'B', 'C']);

    await expect(service.reorder({ ids: mangle(ids) })).rejects.toThrow(
      BadRequestException,
    );

    // The real point of this spec: a partially-applied reorder would be an
    // ordering the admin never chose, and it would look deliberate.
    await expect(currentOrder()).resolves.toEqual(['A', 'B', 'C']);
  });

  it('reports the stale case with the code the admin client switches on', async () => {
    await seedItems(['A']);

    await expect(service.reorder({ ids: ['nope'] })).rejects.toMatchObject({
      response: { errorCode: ROADMAP_REORDER_STALE },
    });
  });

  it('ignores soft-deleted rows on both sides of the comparison', async () => {
    const [a, b, c] = await seedItems(['A', 'B', 'C']);
    await service.remove(b);

    // Sending only the LIVE ids must succeed...
    await service.reorder({ ids: [c, a] });
    await expect(currentOrder()).resolves.toEqual(['C', 'A']);

    // ...and including the tombstone must not.
    await expect(service.reorder({ ids: [c, a, b] })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('tolerates a tombstone whose sortOrder collides with a live row', async () => {
    const [a, b] = await seedItems(['A', 'B']);
    await service.remove(a); // keeps sortOrder 0

    // Renumbering the survivor to 0 collides with the deleted row's value.
    // That is an accepted residual (see AdminRoadmapService) — it must not error, and the
    // read must not resurrect the tombstone.
    await service.reorder({ ids: [b] });

    await expect(currentOrder()).resolves.toEqual(['B']);
  });

  it('refuses to update a row that was soft-deleted concurrently', async () => {
    const [a] = await seedItems(['A']);
    await service.remove(a);

    // The guard lives on the WRITE (`updateMany where deletedAt: null`). A
    // check-then-update pair would pass its check and then revive the
    // tombstone, because Prisma's transactions run at READ COMMITTED where a
    // bare read takes no lock.
    await expect(
      service.update(a, { en: { title: 'X', description: 'Y' } }),
    ).rejects.toThrow(/not found/i);

    const row = await prisma.roadmapItem.findUniqueOrThrow({
      where: { id: a },
      select: { titleEn: true, deletedAt: true },
    });
    expect(row.titleEn).toBe('A');
    expect(row.deletedAt).not.toBeNull();
  });

  it('refuses to delete an already-deleted row instead of re-stamping it', async () => {
    const [a] = await seedItems(['A']);
    await service.remove(a);
    const first = await prisma.roadmapItem.findUniqueOrThrow({
      where: { id: a },
      select: { deletedAt: true },
    });

    await expect(service.remove(a)).rejects.toThrow(/not found/i);

    const second = await prisma.roadmapItem.findUniqueOrThrow({
      where: { id: a },
      select: { deletedAt: true },
    });
    // 204 on a second delete would be a lie, and it would move the timestamp.
    expect(second.deletedAt).toEqual(first.deletedAt);
  });

  it('lets the DB reject a blank string, so "absent" stays exactly null', async () => {
    // The service normalises blanks to null and is the primary gate. This
    // asserts the backstop underneath it: a writer that skipped the service
    // cannot store "" and quietly create a second spelling of "not
    // translated".
    await expect(
      prisma.roadmapItem.create({
        data: {
          titleEn: 'A',
          descriptionEn: 'body',
          sortOrder: 0,
          titleZhTw: '',
        },
      }),
    ).rejects.toThrow(/roadmap_items_blank_is_null_check/);

    // NULL remains perfectly legal — the constraint targets "", not absence.
    await expect(
      prisma.roadmapItem.create({
        data: {
          titleEn: 'B',
          descriptionEn: 'body',
          sortOrder: 1,
          titleZhTw: null,
        },
      }),
    ).resolves.toBeDefined();
  });
});
