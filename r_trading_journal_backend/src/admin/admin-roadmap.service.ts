import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ROADMAP_MAX_ITEMS,
  roadmapOrderBy,
} from '../roadmap/roadmap.constants';
import {
  AdminRoadmapItemDto,
  CreateRoadmapItemDto,
  ROADMAP_FULL,
  ROADMAP_REORDER_STALE,
  ReorderRoadmapDto,
  RoadmapContentDto,
  UpdateRoadmapItemDto,
} from './dto/roadmap.dto';

/** Every column the admin list returns — the user-facing shape plus state. */
const ADMIN_SELECT = {
  id: true,
  timeLabelEn: true,
  timeLabelZhTw: true,
  titleEn: true,
  titleZhTw: true,
  descriptionEn: true,
  descriptionZhTw: true,
  sortOrder: true,
  isPublished: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.RoadmapItemSelect;

/**
 * Collapses blank input to `null`.
 *
 * This is the enforcement point for the contract stated in the DTO and
 * `API_CONTRACTS.md`: "absent" has exactly ONE representation. Without it a
 * cleared admin field would store `""`, and "translated to nothing" and "not
 * translated" would become two spellings of one state — the client's fallback
 * and the admin list's missing-translation marker would then be free to
 * disagree about which one a `""` is
 * (`.agent/rules/frontend_conventions.md` — emptiness is not absence).
 *
 * A DB CHECK constraint backs this up, so forgetting to call it fails loudly
 * rather than quietly writing a state the contract says cannot exist.
 */
function blankToNull(value: string | null | undefined): string | null {
  // `null` is genuinely reachable: `@IsOptional()` on the content fields lets
  // `{"timeLabel": null}` through the pipe unchanged.
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Required text: trimmed, and never allowed to become empty.
 *
 * Only `title` uses this. `timeLabel` and `description` go through
 * `blankToNull` in BOTH languages — a title-only entry is a legitimate state.
 */
function requiredText(value: string): string {
  return value.trim();
}

/**
 * Admin management of the roadmap.
 *
 * Separate from `RoadmapService` on purpose: that one is the read every
 * signed-in user hits and knows nothing about unpublished rows or writes. The
 * two share only the ordering rule, which is not enough of an invariant to
 * justify merging them.
 *
 * Design notes (rejected options in brackets):
 *  - Reorder is ONE full-set write (`POST /admin/roadmap/reorder { ids }`) checked
 *    against the live set; a mismatch is `400 ROADMAP_REORDER_STALE` and the
 *    client refetches. [A per-row `sortOrder` PATCH would be N writes with N
 *    in-between states, and a stale admin tab could silently drop an item from
 *    the order.] Updates run in canonical id order so two callers queue on row
 *    locks instead of deadlocking; this is a discipline, not a lock, because the
 *    surface has one actor.
 *  - `sortOrder` is deliberately NOT unique (a reorder rewrites the whole set, and
 *    a unique index would fight the in-between states). A soft-deleted row keeps
 *    its old `sortOrder`, so a value can collide with a tombstone. That is
 *    harmless: every read filters `deletedAt: null`. Do not turn it into a
 *    unique index.
 *  - Soft-delete (`deletedAt`) although convention 13 only covers user-owned data:
 *    it keeps the read rule uniform and a deleted published item recoverable.
 *  - There is no status enum (planned / shipped): a shipped list is a changelog,
 *    a different feature. `isPublished` only lets an item be drafted first.
 */
@Injectable()
export class AdminRoadmapService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every non-deleted item, published or not, in timeline order. */
  async list(): Promise<AdminRoadmapItemDto[]> {
    return this.prisma.roadmapItem.findMany({
      where: { deletedAt: null },
      orderBy: roadmapOrderBy(),
      select: ADMIN_SELECT,
    });
  }

  async create(dto: CreateRoadmapItemDto): Promise<AdminRoadmapItemDto> {
    return this.prisma.$transaction(async (tx) => {
      // New items land at the END of the timeline. Reading the max here is
      // NOT collision-free at READ COMMITTED — two concurrent creates can
      // both see it and write the same value. Accepted: this is a
      // single-actor surface, sortOrder is not unique, and the createdAt
      // tiebreak keeps the rendered order deterministic anyway.
      // The ceiling binds HERE, at write time. Enforced only on the read it
      // would not be a bound at all — past it the user-facing timeline starts
      // dropping entries, and reorder becomes permanently impossible because
      // the full id set trips @ArrayMaxSize. Refusing the 201st create is what
      // keeps the read, the reorder and this write agreeing on one number.
      const liveCount = await tx.roadmapItem.count({
        where: { deletedAt: null },
      });
      if (liveCount >= ROADMAP_MAX_ITEMS) {
        throw new BadRequestException({
          errorCode: ROADMAP_FULL,
          message:
            `The roadmap already holds ${ROADMAP_MAX_ITEMS} items. Delete ` +
            'one before adding another.',
        });
      }

      const last = await tx.roadmapItem.findFirst({
        where: { deletedAt: null },
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });

      return tx.roadmapItem.create({
        data: {
          ...this.contentColumns(dto.en, dto.zhTW),
          sortOrder: (last?.sortOrder ?? -1) + 1,
          isPublished: dto.isPublished ?? false,
        },
        select: ADMIN_SELECT,
      });
    });
  }

  async update(
    id: string,
    dto: UpdateRoadmapItemDto,
  ): Promise<AdminRoadmapItemDto> {
    // Omit-vs-clear (frontend_conventions), spelled out in three states so
    // "leave it alone" and "remove it" can never collapse into one:
    //   zhTW omitted  → the stored translation is untouched
    //   zhTW object   → it is replaced
    //   zhTW === null → it is CLEARED
    // Clearing needs the explicit null because a variant still requires its
    // own title — a blank title is a 400, not a remove instruction.
    const data: Prisma.RoadmapItemUpdateInput = {
      ...(dto.en !== undefined
        ? {
            timeLabelEn: blankToNull(dto.en.timeLabel),
            titleEn: requiredText(dto.en.title),
            descriptionEn: blankToNull(dto.en.description),
          }
        : {}),
      ...(dto.zhTW === undefined
        ? {}
        : {
            timeLabelZhTw: blankToNull(dto.zhTW?.timeLabel),
            titleZhTw: blankToNull(dto.zhTW?.title),
            descriptionZhTw: blankToNull(dto.zhTW?.description),
          }),
      ...(dto.isPublished === undefined
        ? {}
        : { isPublished: dto.isPublished }),
    };

    return this.updateLive(id, data);
  }

  /** Soft-delete (convention #13) — the row keeps its old `sortOrder`. */
  async remove(id: string): Promise<void> {
    await this.updateLive(id, { deletedAt: new Date() });
  }

  /**
   * Rewrites the whole ordering in one transaction and returns the fresh list,
   * so the client resyncs without a second round trip.
   */
  async reorder(dto: ReorderRoadmapDto): Promise<AdminRoadmapItemDto[]> {
    return this.prisma.$transaction(async (tx) => {
      const live = await tx.roadmapItem.findMany({
        where: { deletedAt: null },
        select: { id: true },
      });

      // The set must match EXACTLY. A missing id would silently strip an item
      // out of the ordering; an extra or duplicated one means the caller is
      // working from a list that no longer exists. Both are the same mistake
      // — a stale tab — and both must be loud, because the alternative is an
      // ordering the admin never chose.
      const liveIds = new Set(live.map((item) => item.id));
      const sent = new Set(dto.ids);
      const matches =
        sent.size === dto.ids.length &&
        sent.size === liveIds.size &&
        dto.ids.every((id) => liveIds.has(id));

      if (!matches) {
        throw new BadRequestException({
          errorCode: ROADMAP_REORDER_STALE,
          message:
            'The roadmap changed since this list was loaded. Refresh and ' +
            'reorder again.',
        });
      }

      // Sequential, and in a CANONICAL (id-sorted) order rather than the
      // caller's order. `Promise.all` reads as "parallel, so order-free", but
      // the write order here is caller-controlled data: two concurrent
      // reorders sending different orderings would take the same row locks in
      // different sequences, which is the textbook deadlock shape. Sorting by
      // id gives every caller the same lock order, so they queue instead of
      // deadlocking. The sortOrder VALUE still comes from the caller's
      // position, which is the part that carries meaning.
      const writes = dto.ids
        .map((id, index) => ({ id, sortOrder: index }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const write of writes) {
        await tx.roadmapItem.update({
          where: { id: write.id },
          data: { sortOrder: write.sortOrder },
        });
      }

      return tx.roadmapItem.findMany({
        where: { deletedAt: null },
        orderBy: roadmapOrderBy(),
        select: ADMIN_SELECT,
      });
    });
  }

  /**
   * Writes to a live row, or 404s — for both "never existed" and "already
   * deleted", since a soft-deleted row is gone as far as every API path is
   * concerned.
   *
   * The `deletedAt: null` predicate is on the WRITE, via `updateMany`, and
   * that placement is the whole point. A check-then-update pair does NOT fix
   * this even inside `$transaction`: Prisma's interactive transactions run at
   * READ COMMITTED, where every statement takes a fresh snapshot and a bare
   * `findFirst` takes no row lock — so a concurrent delete can land between
   * the two and the update happily revives a tombstone. (The same
   * misreading applies to `create`'s `max + 1`; a transaction is not a
   * snapshot.) Matching zero rows is what makes the 404 truthful.
   *
   * `updateMany` cannot return the row, so the read that follows is a second
   * statement. It needs no guard of its own: the row is fetched by primary
   * key after a write that proved it live, and a delete racing in after that
   * point is simply a later event than this request.
   */
  private async updateLive(
    id: string,
    data: Prisma.RoadmapItemUpdateInput,
  ): Promise<AdminRoadmapItemDto> {
    const { count } = await this.prisma.roadmapItem.updateMany({
      where: { id, deletedAt: null },
      data: data as Prisma.RoadmapItemUpdateManyMutationInput,
    });
    if (count === 0) throw new NotFoundException('Roadmap item not found');

    const row = await this.prisma.roadmapItem.findUniqueOrThrow({
      where: { id },
      select: ADMIN_SELECT,
    });
    return row;
  }

  /** Flattens the nested per-language body into the flat columns. */
  private contentColumns(
    en: RoadmapContentDto,
    zhTW: RoadmapContentDto | null | undefined,
  ) {
    return {
      timeLabelEn: blankToNull(en.timeLabel),
      titleEn: requiredText(en.title),
      descriptionEn: blankToNull(en.description),
      timeLabelZhTw: blankToNull(zhTW?.timeLabel),
      titleZhTw: blankToNull(zhTW?.title),
      descriptionZhTw: blankToNull(zhTW?.description),
    };
  }
}
