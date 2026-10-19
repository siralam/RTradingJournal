import { Test, TestingModule } from '@nestjs/testing';
import {
  NotificationsService,
  NOTIFICATIONS_LIMIT,
} from './notifications.service';
import { PrismaService } from '../prisma/prisma.service';

describe('NotificationsService', () => {
  let service: NotificationsService;

  const prismaMock = {
    notification: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
      createMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = module.get(NotificationsService);
  });

  describe('findAll', () => {
    it('returns the latest window, newest first, excluding soft-deleted rows', async () => {
      const createdAt = new Date('2026-06-12T10:00:00.000Z');
      prismaMock.notification.findMany.mockResolvedValue([
        {
          id: 'n1',
          userId: 'u1',
          title: null,
          body: 'Price data refreshed',
          url: null,
          isRead: false,
          deletedAt: null,
          createdAt,
          updatedAt: createdAt,
        },
      ]);

      const result = await service.findAll('u1');

      expect(prismaMock.notification.findMany).toHaveBeenCalledWith({
        where: { userId: 'u1', deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: NOTIFICATIONS_LIMIT,
      });
      expect(result).toEqual([
        {
          id: 'n1',
          title: null,
          body: 'Price data refreshed',
          url: null,
          isRead: false,
          createdAt: '2026-06-12T10:00:00.000Z',
        },
      ]);
    });

    it('keeps a null title as null on the wire (never an empty string)', async () => {
      const createdAt = new Date('2026-06-12T10:00:00.000Z');
      prismaMock.notification.findMany.mockResolvedValue([
        {
          id: 'n2',
          userId: 'u1',
          title: 'Import finished',
          body: '124 transactions added',
          url: '/transactions',
          isRead: true,
          deletedAt: null,
          createdAt,
          updatedAt: createdAt,
        },
      ]);

      const [item] = await service.findAll('u1');
      expect(item.title).toBe('Import finished');
      expect(item.url).toBe('/transactions');
      expect(item.isRead).toBe(true);
    });
  });

  describe('markAllRead', () => {
    it('marks only the unread, non-deleted rows of this user', async () => {
      prismaMock.notification.updateMany.mockResolvedValue({ count: 3 });

      await service.markAllRead('u1');

      expect(prismaMock.notification.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', isRead: false, deletedAt: null },
        data: { isRead: true },
      });
    });
  });

  describe('createForUser', () => {
    const createdAt = new Date('2026-06-12T10:00:00.000Z');
    const createdRow = {
      id: 'n3',
      userId: 'u1',
      title: null,
      body: 'Hello',
      url: null,
      isRead: false,
      deletedAt: null,
      createdAt,
      updatedAt: createdAt,
    };

    it('stores explicit nulls for omitted optional fields and returns the wire shape', async () => {
      prismaMock.notification.create.mockResolvedValue(createdRow);

      const result = await service.createForUser('u1', { body: 'Hello' });

      expect(prismaMock.notification.create).toHaveBeenCalledWith({
        data: { userId: 'u1', title: null, body: 'Hello', url: null },
      });
      expect(result).toEqual({
        id: 'n3',
        title: null,
        body: 'Hello',
        url: null,
        isRead: false,
        createdAt: '2026-06-12T10:00:00.000Z',
      });
    });

    it('passes title and url through when provided', async () => {
      prismaMock.notification.create.mockResolvedValue({
        ...createdRow,
        id: 'n4',
        title: 'Import finished',
        body: '124 transactions added',
        url: '/transactions',
      });

      await service.createForUser('u1', {
        title: 'Import finished',
        body: '124 transactions added',
        url: '/transactions',
      });

      expect(prismaMock.notification.create).toHaveBeenCalledWith({
        data: {
          userId: 'u1',
          title: 'Import finished',
          body: '124 transactions added',
          url: '/transactions',
        },
      });
    });
  });

  describe('createForUsers', () => {
    it('inserts all rows in ONE createMany with explicit nulls and returns the count', async () => {
      prismaMock.notification.createMany.mockResolvedValue({ count: 2 });

      const count = await service.createForUsers([
        { userId: 'u1', body: 'Hello' },
        { userId: 'u2', title: 'Notice', body: '你好', url: '/settings' },
      ]);

      expect(count).toBe(2);
      expect(prismaMock.notification.createMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.notification.createMany).toHaveBeenCalledWith({
        data: [
          { userId: 'u1', title: null, body: 'Hello', url: null },
          { userId: 'u2', title: 'Notice', body: '你好', url: '/settings' },
        ],
      });
    });

    it('no-ops on an empty input without touching the DB', async () => {
      const count = await service.createForUsers([]);
      expect(count).toBe(0);
      expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
    });
  });
});
