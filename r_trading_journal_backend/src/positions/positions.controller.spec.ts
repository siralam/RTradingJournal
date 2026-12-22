import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { PositionsController } from './positions.controller';
import { PositionsService } from './positions.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';

describe('PositionsController', () => {
  let controller: PositionsController;

  const positionsServiceMock = { deleteAllForUser: jest.fn() };
  const portfolioServiceMock = {};
  const configMock = { get: jest.fn() };

  const req = { user: { id: 'u1' } } as AuthenticatedRequest;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PositionsController],
      providers: [
        { provide: PositionsService, useValue: positionsServiceMock },
        { provide: PortfolioService, useValue: portfolioServiceMock },
        { provide: ConfigService, useValue: configMock },
      ],
    })
      .overrideGuard(JwtOrApiTokenGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(PositionsController);
  });

  describe('nukeAll (dev-only gate)', () => {
    it('wipes positions for the authenticated user outside production', async () => {
      configMock.get.mockReturnValue('development');
      positionsServiceMock.deleteAllForUser.mockResolvedValue({ deleted: 4 });

      await expect(controller.nukeAll(req)).resolves.toEqual({ deleted: 4 });
      expect(positionsServiceMock.deleteAllForUser).toHaveBeenCalledWith('u1');
    });

    it('returns 404 in production (endpoint indistinguishable from absent)', async () => {
      configMock.get.mockReturnValue('production');

      await expect(controller.nukeAll(req)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(positionsServiceMock.deleteAllForUser).not.toHaveBeenCalled();
    });

    it('treats an unset NODE_ENV as development (the get() default applies)', async () => {
      configMock.get.mockImplementation(
        (_key: string, defaultValue: string) => defaultValue,
      );
      positionsServiceMock.deleteAllForUser.mockResolvedValue({ deleted: 0 });

      await expect(controller.nukeAll(req)).resolves.toEqual({ deleted: 0 });
      expect(positionsServiceMock.deleteAllForUser).toHaveBeenCalledWith('u1');
    });
  });
});
