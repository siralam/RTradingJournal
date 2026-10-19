import { NotFoundException } from '@nestjs/common';
import {
  AdminAnnouncementsService,
  ANNOUNCEMENT_FANOUT_BATCH,
} from './admin-announcements.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateAnnouncementDto } from './dto/create-announcement.dto';

function makeService() {
  const prisma = {
    user: { findUnique: jest.fn(), findMany: jest.fn() },
  };
  const notifications = {
    createForUser: jest.fn().mockResolvedValue({}),
    createForUsers: jest.fn(
      (inputs: unknown[]): Promise<number> => Promise.resolve(inputs.length),
    ),
  };
  const service = new AdminAnnouncementsService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { service, prisma, notifications };
}

function dto(overrides: Partial<CreateAnnouncementDto> = {}) {
  return {
    audience: 'all',
    en: { title: 'Maintenance', body: 'Down on Sunday' },
    zhTW: { title: '維護', body: '週日暫停服務' },
    url: '/settings',
    ...overrides,
  } as CreateAnnouncementDto;
}

function user(id: string, preferredLanguage: string | null) {
  return { id, settings: { preferredLanguage } };
}

describe('AdminAnnouncementsService.announce — single user', () => {
  it('404s on an unknown target user', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(
      service.announce(dto({ audience: 'user', userId: 'missing' })),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('renders the zh-TW variant for a zh-TW recipient', async () => {
    const { service, prisma, notifications } = makeService();
    prisma.user.findUnique.mockResolvedValue(user('u1', 'zh-TW'));
    const res = await service.announce(dto({ audience: 'user', userId: 'u1' }));
    expect(res).toEqual({ recipientCount: 1 });
    expect(notifications.createForUser).toHaveBeenCalledWith('u1', {
      title: '維護',
      body: '週日暫停服務',
      url: '/settings',
    });
  });

  it('falls back to en for a zh-TW recipient when no zh-TW variant is provided', async () => {
    const { service, prisma, notifications } = makeService();
    prisma.user.findUnique.mockResolvedValue(user('u1', 'zh-TW'));
    await service.announce(
      dto({ audience: 'user', userId: 'u1', zhTW: undefined }),
    );
    expect(notifications.createForUser).toHaveBeenCalledWith('u1', {
      title: 'Maintenance',
      body: 'Down on Sunday',
      url: '/settings',
    });
  });

  it('renders en for a recipient with no preferred language (null = follow browser)', async () => {
    const { service, prisma, notifications } = makeService();
    prisma.user.findUnique.mockResolvedValue(user('u1', null));
    await service.announce(dto({ audience: 'user', userId: 'u1' }));
    expect(notifications.createForUser).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ body: 'Down on Sunday' }),
    );
  });

  it('passes omitted title/url through as undefined (emptiness stays absence)', async () => {
    const { service, prisma, notifications } = makeService();
    prisma.user.findUnique.mockResolvedValue(user('u1', 'en'));
    await service.announce(
      dto({
        audience: 'user',
        userId: 'u1',
        en: { body: 'Body only' },
        zhTW: undefined,
        url: undefined,
      }),
    );
    expect(notifications.createForUser).toHaveBeenCalledWith('u1', {
      title: undefined,
      body: 'Body only',
      url: undefined,
    });
  });
});

describe('AdminAnnouncementsService.announce — all users', () => {
  it('an empty user table yields recipientCount 0 without inserting', async () => {
    const { service, prisma, notifications } = makeService();
    prisma.user.findMany.mockResolvedValueOnce([]);
    const res = await service.announce(dto());
    expect(res).toEqual({ recipientCount: 0 });
    expect(notifications.createForUsers).not.toHaveBeenCalled();
  });

  it('fans out per recipient language and counts inserted rows', async () => {
    const { service, prisma, notifications } = makeService();
    prisma.user.findMany.mockResolvedValueOnce([
      user('u1', 'en'),
      user('u2', 'zh-TW'),
      // Settings row can be absent entirely for a fresh account.
      { id: 'u3', settings: null },
    ]);
    const res = await service.announce(dto());
    expect(res).toEqual({ recipientCount: 3 });
    expect(notifications.createForUsers).toHaveBeenCalledTimes(1);
    const [inputs] = (
      notifications.createForUsers.mock.calls as [
        Array<{ userId: string; title?: string; body: string; url?: string }>,
      ][]
    )[0];
    expect(inputs).toEqual([
      {
        userId: 'u1',
        title: 'Maintenance',
        body: 'Down on Sunday',
        url: '/settings',
      },
      { userId: 'u2', title: '維護', body: '週日暫停服務', url: '/settings' },
      {
        userId: 'u3',
        title: 'Maintenance',
        body: 'Down on Sunday',
        url: '/settings',
      },
    ]);
  });

  it('pages the fan-out by id cursor when a full batch comes back', async () => {
    const { service, prisma, notifications } = makeService();
    const fullBatch = Array.from(
      { length: ANNOUNCEMENT_FANOUT_BATCH },
      (_, i) => user(`u${String(i).padStart(4, '0')}`, 'en'),
    );
    prisma.user.findMany
      .mockResolvedValueOnce(fullBatch)
      .mockResolvedValueOnce([user('zz-last', 'en')]);
    const res = await service.announce(dto());
    expect(res).toEqual({ recipientCount: ANNOUNCEMENT_FANOUT_BATCH + 1 });
    expect(notifications.createForUsers).toHaveBeenCalledTimes(2);
    // Second page resumes AFTER the last id of the first page.
    const secondCallArgs = (
      prisma.user.findMany.mock.calls as [
        { cursor?: { id: string }; skip?: number },
      ][]
    )[1][0];
    expect(secondCallArgs.cursor).toEqual({
      id: fullBatch[fullBatch.length - 1].id,
    });
    expect(secondCallArgs.skip).toBe(1);
  });
});
