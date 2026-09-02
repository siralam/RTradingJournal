import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RoadmapItemDto } from './dto';
import { ROADMAP_MAX_ITEMS, roadmapOrderBy } from './roadmap.constants';

/**
 * The user-facing roadmap read (DECISIONS.md ADR-75).
 *
 * Read-only, and deliberately kept separate from the admin roadmap service
 * that will own the unpublished read and every write. The two share only the
 * ordering rule (`roadmapOrderBy`), which is not enough of an invariant to
 * justify one service — merging them would drag write concerns into the path
 * every signed-in user hits.
 */
@Injectable()
export class RoadmapService {
  private readonly logger = new Logger(RoadmapService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Published, non-deleted items, nearest first. */
  async getPublishedItems(): Promise<RoadmapItemDto[]> {
    // Fetch one MORE than the ceiling purely to detect hitting it. A bare
    // `take` cannot distinguish a complete roadmap from a truncated one, and
    // this endpoint does not paginate, so a silent cut would simply remove
    // entries from the page with nothing to notice it by.
    const rows = await this.prisma.roadmapItem.findMany({
      where: { isPublished: true, deletedAt: null },
      orderBy: roadmapOrderBy(),
      take: ROADMAP_MAX_ITEMS + 1,
      select: {
        id: true,
        timeLabelEn: true,
        timeLabelZhTw: true,
        titleEn: true,
        titleZhTw: true,
        descriptionEn: true,
        descriptionZhTw: true,
      },
    });

    if (rows.length > ROADMAP_MAX_ITEMS) {
      this.logger.warn(
        `Published roadmap items exceed the ${ROADMAP_MAX_ITEMS}-item ceiling; ` +
          `serving the first ${ROADMAP_MAX_ITEMS}. Entries past the cut are ` +
          `invisible to users — unpublish or delete some, or raise ` +
          `ROADMAP_MAX_ITEMS.`,
      );
      return rows.slice(0, ROADMAP_MAX_ITEMS);
    }

    return rows;
  }
}
