import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';

describe('NotificationsController', () => {
  let controller: NotificationsController;

  const serviceMock = {
    findAll: jest.fn(),
    markAllRead: jest.fn(),
    createForUser: jest.fn(),
  };
  const configMock = { get: jest.fn() };

  const req = { user: { id: 'u1' } } as AuthenticatedRequest;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [
        { provide: NotificationsService, useValue: serviceMock },
        { provide: ConfigService, useValue: configMock },
      ],
    }).compile();

    controller = module.get(NotificationsController);
  });

  describe('create (dev-only gate)', () => {
    const dto = { body: 'Hello' };

    it('creates for the authenticated user outside production', async () => {
      configMock.get.mockReturnValue('development');
      serviceMock.createForUser.mockResolvedValue({ id: 'n1' });

      await expect(controller.create(req, dto)).resolves.toEqual({
        id: 'n1',
      });
      expect(serviceMock.createForUser).toHaveBeenCalledWith('u1', dto);
    });

    it('returns 404 in production (endpoint indistinguishable from absent)', async () => {
      configMock.get.mockReturnValue('production');

      await expect(controller.create(req, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(serviceMock.createForUser).not.toHaveBeenCalled();
    });

    it('treats an unset NODE_ENV as development (the get() default applies)', async () => {
      // Emulate ConfigService default-argument behavior for a missing key.
      configMock.get.mockImplementation(
        (_key: string, defaultValue: string) => defaultValue,
      );
      serviceMock.createForUser.mockResolvedValue({ id: 'n2' });

      await expect(controller.create(req, dto)).resolves.toEqual({
        id: 'n2',
      });
      expect(serviceMock.createForUser).toHaveBeenCalledWith('u1', dto);
    });
  });

  it('findAll delegates with the authenticated user id', async () => {
    serviceMock.findAll.mockResolvedValue([]);
    await expect(controller.findAll(req)).resolves.toEqual([]);
    expect(serviceMock.findAll).toHaveBeenCalledWith('u1');
  });

  it('markAllRead delegates with the authenticated user id', async () => {
    serviceMock.markAllRead.mockResolvedValue(undefined);
    await controller.markAllRead(req);
    expect(serviceMock.markAllRead).toHaveBeenCalledWith('u1');
  });
});
