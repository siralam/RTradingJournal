import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { resolveLocale } from '../common/locale';
import {
  AnnouncementResultDto,
  CreateAnnouncementDto,
} from './dto/create-announcement.dto';

/** Recipients per createMany chunk on the "all" fan-out. */
export const ANNOUNCEMENT_FANOUT_BATCH = 1000;

/**
 * Admin-composed announcements delivered through the notification bell — the
 * second real notification producer after import-completion. Content is raw strings rendered per recipient at CREATION time
 * (the notification contract), so the composer supplies both language variants and
 * this service picks per recipient's `preferredLanguage` (zh-TW falls back to
 * `en` when no zh-TW variant was provided).
 *
 * The "all" fan-out pages users by id cursor and inserts one `createMany` per
 * chunk — synchronous in the request. At the ~100k-user target that is ~100
 * statements (a few seconds), accepted for a rare owner-initiated action;
 * revisit as an async job only if it ever becomes slow in practice.
 *
 * Accepted residuals: the fan-out is NOT atomic across chunks. A database error
 * in the middle leaves the earlier chunks delivered, and an admin retry sends
 * to those recipients again (duplicate notifications, no data corruption).
 * There is no audit trail of announcements (see the admin audit log item in
 * TODO.md).
 */
@Injectable()
export class AdminAnnouncementsService {
  private readonly logger = new Logger(AdminAnnouncementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async announce(dto: CreateAnnouncementDto): Promise<AnnouncementResultDto> {
    if (dto.audience === 'user') {
      // ValidateIf guarantees userId is present for audience 'user'.
      const userId = dto.userId as string;
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          settings: { select: { preferredLanguage: true } },
        },
      });
      if (!user) throw new NotFoundException('User not found');
      await this.notifications.createForUser(user.id, {
        ...this.pickContent(dto, user.settings?.preferredLanguage ?? null),
        url: dto.url,
      });
      return { recipientCount: 1 };
    }

    // audience 'all' — cursor-paged fan-out.
    let recipientCount = 0;
    let cursor: string | undefined;
    for (;;) {
      const users = await this.prisma.user.findMany({
        take: ANNOUNCEMENT_FANOUT_BATCH,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        orderBy: { id: 'asc' },
        select: {
          id: true,
          settings: { select: { preferredLanguage: true } },
        },
      });
      if (users.length === 0) break;
      recipientCount += await this.notifications.createForUsers(
        users.map((u) => ({
          userId: u.id,
          ...this.pickContent(dto, u.settings?.preferredLanguage ?? null),
          url: dto.url,
        })),
      );
      cursor = users[users.length - 1].id;
      if (users.length < ANNOUNCEMENT_FANOUT_BATCH) break;
    }
    this.logger.log(`Announcement fanned out to ${recipientCount} user(s)`);
    return { recipientCount };
  }

  /** Pick the variant for one recipient (rendered at creation time). */
  private pickContent(
    dto: CreateAnnouncementDto,
    preferredLanguage: string | null,
  ): { title?: string; body: string } {
    const locale = resolveLocale(preferredLanguage);
    const content = locale === 'zh-TW' && dto.zhTW ? dto.zhTW : dto.en;
    return { title: content.title, body: content.body };
  }
}
