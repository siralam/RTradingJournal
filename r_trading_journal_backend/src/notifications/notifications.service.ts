import { Injectable } from '@nestjs/common';
import { Notification } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// The read path always serves the latest window; older rows simply age out of
// view (no pagination in v1 — the popup is a small scrollable list).
export const NOTIFICATIONS_LIMIT = 50;

export interface CreateNotificationInput {
  // Optional bold headline. Omit for body-only notifications — never pass "".
  title?: string;
  body: string;
  // App-internal route path (e.g. "/transactions") or absolute http(s) URL.
  url?: string;
}

function toWire(n: Notification) {
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    url: n.url,
    isRead: n.isRead,
    createdAt: n.createdAt.toISOString(),
  };
}

@Injectable()
export class NotificationsService {
  constructor(private prisma: PrismaService) {}

  async findAll(userId: string) {
    const notifications = await this.prisma.notification.findMany({
      where: { userId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: NOTIFICATIONS_LIMIT,
    });

    return notifications.map(toWire);
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, isRead: false, deletedAt: null },
      data: { isRead: true },
    });
  }

  /**
   * Internal producer API — production code has no public create endpoint
   * (the only HTTP caller is the DEV-ONLY Developer Tools widget, gated in
   * the controller). Future producers (e.g. the recurring-entry generators)
   * call this directly. `title`/`body` must already be rendered in the
   * recipient's preferred language at creation time (DECISIONS.md ADR-40).
   */
  async createForUser(userId: string, input: CreateNotificationInput) {
    const created = await this.prisma.notification.create({
      data: {
        userId,
        title: input.title ?? null,
        body: input.body,
        url: input.url ?? null,
      },
    });
    return toWire(created);
  }

  /**
   * Batch producer insert — ONE `createMany` statement for a set of
   * already-rendered rows (the announcement fan-out chunks its recipients and
   * calls this per chunk). Same ADR-40 contract as `createForUser`: content
   * must be rendered in each recipient's language BEFORE it gets here.
   * Returns the inserted count.
   */
  async createForUsers(
    inputs: Array<{ userId: string } & CreateNotificationInput>,
  ): Promise<number> {
    if (inputs.length === 0) return 0;
    const result = await this.prisma.notification.createMany({
      data: inputs.map((i) => ({
        userId: i.userId,
        title: i.title ?? null,
        body: i.body,
        url: i.url ?? null,
      })),
    });
    return result.count;
  }
}
