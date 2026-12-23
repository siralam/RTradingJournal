import { NotFoundException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import { THROTTLER_NAMES } from '../common/throttler.config';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { ALLOW_API_TOKEN_KEY } from '../api-tokens/decorators/allow-api-token.decorator';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { BrokerConnectionController } from './broker-connection.controller';
import { BrokerSyncController } from './broker-sync.controller';
import type { BrokerApproveService } from './broker-approve.service';
import type { BrokerSyncService } from './broker-sync.service';

const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

describe('BrokerSync controllers (guards, throttle names, cross-tenant)', () => {
  it('keeps BrokerConnectionController JWT-only and scopes every BrokerSyncController route to broker:sync', () => {
    const connClassGuards =
      (Reflect.getMetadata('__guards__', BrokerConnectionController) as
        | unknown[]
        | undefined) ?? [];
    expect(connClassGuards).toEqual([JwtAuthGuard]);
    expect(connClassGuards).not.toContain(JwtOrApiTokenGuard);
    expect(
      Reflect.getMetadata(ALLOW_API_TOKEN_KEY, BrokerConnectionController),
    ).toBeUndefined();

    const syncClassGuards =
      (Reflect.getMetadata('__guards__', BrokerSyncController) as
        | unknown[]
        | undefined) ?? [];
    expect(syncClassGuards).toEqual([JwtOrApiTokenGuard]);
    expect(
      Reflect.getMetadata(ALLOW_API_TOKEN_KEY, BrokerSyncController),
    ).toBeUndefined();

    const connHandlers = [
      'listConnections',
      'getConnection',
      'upsertConnection',
      'testConnection',
      'deleteConnection',
      'getFutuConnection',
      'generateFutuKeyPair',
      'upsertFutuConnection',
      'testFutuConnection',
      'deleteFutuConnection',
    ];
    for (const method of connHandlers) {
      const handler = (
        BrokerConnectionController.prototype as unknown as Record<
          string,
          object
        >
      )[method];
      expect(Reflect.getMetadata(ALLOW_API_TOKEN_KEY, handler)).toBeUndefined();
    }

    const syncHandlers = [
      'triggerSync',
      'triggerFutuSync',
      'listRuns',
      'listPending',
      'updatePending',
      'approvePending',
      'dismissPending',
      'restorePending',
    ];
    for (const method of syncHandlers) {
      const handler = (
        BrokerSyncController.prototype as unknown as Record<string, object>
      )[method];
      expect(Reflect.getMetadata(ALLOW_API_TOKEN_KEY, handler)).toBe(
        'broker:sync',
      );
    }
  });

  it('uses only registered @Throttle names and places UserThrottlerGuard after the auth guard on all throttled routes', () => {
    const checks: Array<{
      ctrl: object;
      proto: object;
      method: string;
      authGuard: unknown;
    }> = [
      {
        ctrl: BrokerSyncController,
        proto: BrokerSyncController.prototype,
        method: 'triggerSync',
        authGuard: JwtOrApiTokenGuard,
      },
      {
        ctrl: BrokerSyncController,
        proto: BrokerSyncController.prototype,
        method: 'triggerFutuSync',
        authGuard: JwtOrApiTokenGuard,
      },
      {
        ctrl: BrokerSyncController,
        proto: BrokerSyncController.prototype,
        method: 'approvePending',
        authGuard: JwtOrApiTokenGuard,
      },
      {
        ctrl: BrokerConnectionController,
        proto: BrokerConnectionController.prototype,
        method: 'testConnection',
        authGuard: JwtAuthGuard,
      },
      {
        ctrl: BrokerConnectionController,
        proto: BrokerConnectionController.prototype,
        method: 'generateFutuKeyPair',
        authGuard: JwtAuthGuard,
      },
      {
        ctrl: BrokerConnectionController,
        proto: BrokerConnectionController.prototype,
        method: 'testFutuConnection',
        authGuard: JwtAuthGuard,
      },
    ];

    for (const { ctrl, proto, method, authGuard } of checks) {
      const classGuards =
        (Reflect.getMetadata('__guards__', ctrl) as unknown[] | undefined) ??
        [];
      const handler = (proto as Record<string, object>)[method];
      const methodGuards =
        (Reflect.getMetadata('__guards__', handler) as unknown[] | undefined) ??
        [];
      const effective = [...classGuards, ...methodGuards];
      expect(effective.indexOf(authGuard)).toBeGreaterThanOrEqual(0);
      expect(effective.indexOf(UserThrottlerGuard)).toBeGreaterThan(
        effective.indexOf(authGuard),
      );

      const metadataKeys = Reflect.getMetadataKeys(handler);
      const limitKeys = metadataKeys.filter(
        (k): k is string =>
          typeof k === 'string' && k.startsWith(THROTTLER_LIMIT),
      );
      expect(limitKeys.length).toBeGreaterThan(0);
      for (const key of limitKeys) {
        expect(THROTTLER_NAMES).toContain(key.slice(THROTTLER_LIMIT.length));
      }
      expect(
        THROTTLER_NAMES.filter(
          (name) =>
            Reflect.getMetadata(`${THROTTLER_LIMIT}${name}`, handler) !==
            undefined,
        ),
      ).toEqual(THROTTLER_NAMES);
    }
  });

  it('propagates cross-tenant 404 from BrokerSyncService on edit/approve/dismiss/restore', async () => {
    const syncService = {
      updatePendingItem: jest
        .fn()
        .mockRejectedValue(new NotFoundException('not found')),
      dismissPendingItems: jest
        .fn()
        .mockRejectedValue(new NotFoundException('not found')),
      restorePendingItem: jest
        .fn()
        .mockRejectedValue(new NotFoundException('not found')),
    } as unknown as BrokerSyncService;
    const approveService = {
      approvePendingItems: jest
        .fn()
        .mockRejectedValue(new NotFoundException('not found')),
    } as unknown as BrokerApproveService;

    const controller = new BrokerSyncController(syncService, approveService);
    const req = { user: { id: 'user-a' } } as AuthenticatedRequest;
    const id = '11111111-1111-4111-8111-111111111111';

    await expect(controller.updatePending(req, id, {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      controller.approvePending(req, { ids: [id] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.dismissPending(req, { ids: [id] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.restorePending(req, id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
