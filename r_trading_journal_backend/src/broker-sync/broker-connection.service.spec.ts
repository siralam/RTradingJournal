import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BrokerConnectionStatus, BrokerProvider, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import {
  BrokerSyncError,
  FutuApiErrorCode,
  IbkrFlexError,
} from './broker-sync.constants';
import { BrokerCredentialCipher } from './crypto/broker-credential.cipher';
import { IbkrFlexApiError, IbkrFlexClient } from './ibkr/ibkr-flex.client';
import { generateFutuEd25519KeyPair } from './futu/futu-auth.signer';
import { FutuApiError, FutuOpenApiClient } from './futu/futu-openapi.client';
import { BrokerConnectionService } from './broker-connection.service';

function makeService(configured = true) {
  const findFirst = jest.fn();
  const findMany = jest.fn();
  const create = jest.fn();
  const update = jest.fn();
  const del = jest.fn();
  const prisma = {
    brokerConnection: { findFirst, findMany, create, update, delete: del },
  } as unknown as PrismaService;
  const portfolio = {
    getDefaultPortfolioId: jest.fn().mockResolvedValue('port-1'),
  } as unknown as PortfolioService;
  const encryptToken = jest.fn(
    (t: string, aad?: string) => `enc:${aad ?? ''}:${t}`,
  );
  const decryptToken = jest.fn((enc: string) => {
    const parts = enc.split(':');
    // Test double format: enc:<userId>:<portfolioId>:<provider>:<payload>
    return parts.length >= 5 ? parts.slice(4).join(':') : parts.slice(-1)[0];
  });
  const cipher = {
    isConfigured: jest.fn().mockReturnValue(configured),
    encryptToken,
    decryptToken,
    extractLast4: jest.fn((t: string) => t.slice(-4)),
  } as unknown as BrokerCredentialCipher;
  const ibkrClient = {
    testCredentials: jest.fn(),
  } as unknown as IbkrFlexClient;
  const futuClient = {
    getAuthorizedAccounts: jest.fn(),
  } as unknown as FutuOpenApiClient;

  return {
    service: new BrokerConnectionService(
      prisma,
      portfolio,
      cipher,
      ibkrClient,
      futuClient,
    ),
    findFirst,
    findMany,
    create,
    update,
    del,
    encryptToken,
    ibkrClient,
    futuClient,
  };
}

describe('BrokerConnectionService', () => {
  it('returns 503 BROKER_SYNC_NOT_CONFIGURED on connection endpoints when key is unset', async () => {
    const h = makeService(false);

    let caught: unknown;
    try {
      await h.service.getConnectionStatus('u1');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    expect((caught as ServiceUnavailableException).getResponse()).toMatchObject(
      { errorCode: BrokerSyncError.BROKER_SYNC_NOT_CONFIGURED },
    );
    await expect(
      h.service.upsertIbkrConnection('u1', {
        token: '12345678901234567890',
        flexQueryId: '999',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(h.service.deleteIbkrConnection('u1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(h.service.testIbkrConnection('u1', {})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('binds encryption AAD to userId:portfolioId:IBKR and never returns raw/encrypted token', async () => {
    const h = makeService(true);
    h.findFirst.mockResolvedValue(null);
    const now = new Date('2026-12-22T00:00:00.000Z');
    h.create.mockResolvedValue({
      id: 'conn-1',
      userId: 'u1',
      portfolioId: 'port-1',
      provider: BrokerProvider.IBKR,
      encryptedToken: 'enc:port-1:IBKR:12345678901234567890',
      tokenLast4: '7890',
      flexQueryId: '12345',
      reportTimezone: 'America/New_York',
      autoSyncEnabled: true,
      autoApproveEnabled: false,
      lastSyncedAt: null,
      lastSyncCursorDate: null,
      lastSyncStatus: BrokerConnectionStatus.OK,
      lastSyncErrorCode: null,
      createdAt: now,
      updatedAt: now,
    });

    const dto = await h.service.upsertIbkrConnection('u1', {
      token: '12345678901234567890',
      flexQueryId: '12345',
      reportTimezone: 'US/Eastern',
    });

    expect(h.encryptToken).toHaveBeenCalledWith(
      '12345678901234567890',
      'u1:port-1:IBKR',
    );
    expect(dto.reportTimezone).toBe('America/New_York');
    expect(dto.tokenLast4).toBe('7890');
    expect(dto.autoApproveEnabled).toBe(false);
    expect('encryptedToken' in dto).toBe(false);
    expect(JSON.stringify(dto)).not.toContain('12345678901234567890');
  });

  it('maps IBKR TOKEN_EXPIRED to 422 instead of 401 so the user JWT is not cleared', async () => {
    const h = makeService(true);
    (h.ibkrClient.testCredentials as jest.Mock).mockRejectedValue(
      new IbkrFlexApiError(
        IbkrFlexError.TOKEN_EXPIRED,
        'Token expired',
        '1012',
      ),
    );

    let caught: unknown;
    try {
      await h.service.testIbkrConnection('u1', {
        token: '12345678901234567890',
        flexQueryId: '12345',
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
    expect((caught as HttpException).getResponse()).toMatchObject({
      errorCode: IbkrFlexError.TOKEN_EXPIRED,
    });
  });

  it('maps IBKR STATEMENT_NOT_AVAILABLE to 422 on connection test', async () => {
    const h = makeService(true);
    (h.ibkrClient.testCredentials as jest.Mock).mockRejectedValue(
      new IbkrFlexApiError(
        IbkrFlexError.STATEMENT_NOT_AVAILABLE,
        'Statement is not available.',
        '1003',
      ),
    );

    let caught: unknown;
    try {
      await h.service.testIbkrConnection('u1', {
        token: '12345678901234567890',
        flexQueryId: '12345',
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
    expect((caught as HttpException).getResponse()).toMatchObject({
      errorCode: IbkrFlexError.STATEMENT_NOT_AVAILABLE,
    });
  });

  it('maps P2002 on concurrent initial upsert to 409 and rejects missing token on create', async () => {
    const h = makeService(true);
    h.findFirst.mockResolvedValue(null);

    await expect(
      h.service.upsertIbkrConnection('u1', { flexQueryId: '12345' }),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

    h.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      h.service.upsertIbkrConnection('u1', {
        token: '12345678901234567890',
        flexQueryId: '12345',
      }),
    ).rejects.toMatchObject({ status: HttpStatus.CONFLICT });
  });

  it('updates an existing connection without requiring token and clears expired error when credentials change', async () => {
    const h = makeService(true);
    const now = new Date('2026-12-22T00:00:00.000Z');
    h.findFirst.mockResolvedValue({
      id: 'conn-1',
      userId: 'u1',
      portfolioId: 'port-1',
      provider: BrokerProvider.IBKR,
      encryptedToken: 'enc:old',
      tokenLast4: '1111',
      flexQueryId: '12345',
      reportTimezone: 'America/New_York',
      autoSyncEnabled: false,
      lastSyncedAt: null,
      lastSyncCursorDate: null,
      lastSyncStatus: BrokerConnectionStatus.TOKEN_EXPIRED,
      lastSyncErrorCode: 'TOKEN_EXPIRED',
      createdAt: now,
      updatedAt: now,
    });
    h.update.mockResolvedValue({
      id: 'conn-1',
      userId: 'u1',
      portfolioId: 'port-1',
      provider: BrokerProvider.IBKR,
      encryptedToken: 'enc:old',
      tokenLast4: '1111',
      flexQueryId: '99999',
      reportTimezone: 'America/New_York',
      autoSyncEnabled: false,
      lastSyncedAt: null,
      lastSyncCursorDate: null,
      lastSyncStatus: BrokerConnectionStatus.OK,
      lastSyncErrorCode: null,
      createdAt: now,
      updatedAt: now,
    });

    const dto = await h.service.upsertIbkrConnection('u1', {
      flexQueryId: '99999',
    });
    expect(dto.lastSyncStatus).toBe(BrokerConnectionStatus.OK);
    expect(dto.lastSyncErrorCode).toBeNull();
    expect(h.encryptToken).not.toHaveBeenCalled();
  });

  it('uses saved credentials on test when omitted and maps RATE_LIMITED to 429', async () => {
    const h = makeService(true);
    h.findFirst.mockResolvedValue({
      id: 'conn-1',
      userId: 'u1',
      portfolioId: 'port-1',
      provider: BrokerProvider.IBKR,
      encryptedToken: 'enc:u1:port-1:IBKR:12345678901234567890',
      tokenLast4: '7890',
      flexQueryId: '12345',
      reportTimezone: 'America/New_York',
      autoSyncEnabled: true,
      autoApproveEnabled: false,
      lastSyncedAt: null,
      lastSyncCursorDate: null,
      lastSyncStatus: BrokerConnectionStatus.OK,
      lastSyncErrorCode: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    (h.ibkrClient.testCredentials as jest.Mock).mockRejectedValue(
      new IbkrFlexApiError(IbkrFlexError.RATE_LIMITED, 'Too many', '1018'),
    );

    let caught: unknown;
    try {
      await h.service.testIbkrConnection('u1', {});
    } catch (err) {
      caught = err;
    }
    expect((caught as HttpException).getStatus()).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
  });

  it('lists both IBKR and FUTU statuses and generates Ed25519 keypairs', async () => {
    const h = makeService(true);
    h.findMany.mockResolvedValue([]);
    const list = await h.service.listConnectionsStatus('u1');
    expect(list.map((c) => c.provider)).toEqual([
      BrokerProvider.IBKR,
      BrokerProvider.FUTU,
    ]);
    expect(list[0].reportTimezone).toBe('America/New_York');
    expect(list[1].reportTimezone).toBe('Asia/Hong_Kong');
    expect(list[1].providerConfig).toBeNull();

    const pair = h.service.generateFutuKeyPair();
    expect(pair.publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(pair.privateKeyPem).toContain('BEGIN PRIVATE KEY');
  });

  it('stores Futu credentials with FUTU-scoped AAD, derives publicKeyPem, and never leaks private key', async () => {
    const h = makeService(true);
    const pair = generateFutuEd25519KeyPair();
    const now = new Date('2026-12-23T00:00:00.000Z');
    h.findFirst.mockResolvedValue(null);
    h.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({
        id: 'conn-futu',
        ...data,
        lastSyncedAt: null,
        lastSyncCursorDate: null,
        lastSyncErrorCode: null,
        createdAt: now,
        updatedAt: now,
      }),
    );

    const dto = await h.service.upsertFutuConnection('u1', {
      appKey: 'futu-app-key-9999',
      privateKeyPem: pair.privateKeyPem,
      selectedAccountIds: ['281756455988247916'],
      defaultCashLogCurrency: 'HKD',
    });

    expect(h.encryptToken).toHaveBeenCalledWith(
      expect.stringContaining('futu-app-key-9999'),
      'u1:port-1:FUTU',
    );
    expect(dto.provider).toBe(BrokerProvider.FUTU);
    expect(dto.flexQueryId).toBeNull();
    expect(dto.tokenLast4).toBe('9999');
    expect(dto.providerConfig?.publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(dto.providerConfig?.selectedAccountIds).toEqual([
      '281756455988247916',
    ]);
    expect(JSON.stringify(dto)).not.toContain('BEGIN PRIVATE KEY');
  });

  it('resets Futu error status when selectedAccountIds change and maps Futu errors without returning 401', async () => {
    const h = makeService(true);
    const pair = generateFutuEd25519KeyPair();
    const now = new Date('2026-12-23T00:00:00.000Z');
    h.findFirst.mockResolvedValue({
      id: 'conn-futu',
      userId: 'u1',
      portfolioId: 'port-1',
      provider: BrokerProvider.FUTU,
      encryptedToken: `enc:u1:port-1:FUTU:${JSON.stringify({
        appKey: 'futu-app-1234',
        privateKeyPem: pair.privateKeyPem,
      })}`,
      tokenLast4: '1234',
      flexQueryId: null,
      providerConfig: {
        publicKeyPem: pair.publicKeyPem,
        authorizedAccounts: [],
        selectedAccountIds: ['111'],
        defaultCashLogCurrency: 'HKD',
      },
      reportTimezone: 'Asia/Hong_Kong',
      autoSyncEnabled: true,
      lastSyncedAt: null,
      lastSyncCursorDate: null,
      lastSyncStatus: BrokerConnectionStatus.ERROR,
      lastSyncErrorCode: 'NO_AUTHORIZED_ACCOUNTS',
      createdAt: now,
      updatedAt: now,
    });
    h.update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({
        id: 'conn-futu',
        userId: 'u1',
        portfolioId: 'port-1',
        provider: BrokerProvider.FUTU,
        reportTimezone: 'Asia/Hong_Kong',
        autoSyncEnabled: true,
        lastSyncedAt: null,
        lastSyncCursorDate: null,
        createdAt: now,
        updatedAt: now,
        ...data,
      }),
    );

    const updated = await h.service.upsertFutuConnection('u1', {
      selectedAccountIds: ['222'],
    });
    expect(updated.lastSyncStatus).toBe(BrokerConnectionStatus.OK);
    expect(updated.lastSyncErrorCode).toBeNull();

    for (const [errCode, expectedStatus] of [
      [FutuApiErrorCode.TOKEN_EXPIRED, HttpStatus.UNPROCESSABLE_ENTITY],
      [
        FutuApiErrorCode.INSUFFICIENT_PERMISSION,
        HttpStatus.UNPROCESSABLE_ENTITY,
      ],
      [FutuApiErrorCode.RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS],
      [FutuApiErrorCode.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE],
    ] as const) {
      (h.futuClient.getAuthorizedAccounts as jest.Mock).mockRejectedValueOnce(
        new FutuApiError(errCode, 'boom'),
      );
      let caught: unknown;
      try {
        await h.service.testFutuConnection('u1', {
          appKey: 'futu-app-1234',
          privateKeyPem: pair.privateKeyPem,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HttpException);
      expect((caught as HttpException).getStatus()).toBe(expectedStatus);
      expect((caught as HttpException).getStatus()).not.toBe(
        HttpStatus.UNAUTHORIZED,
      );
    }

    (h.futuClient.getAuthorizedAccounts as jest.Mock).mockResolvedValueOnce([]);
    await expect(
      h.service.testFutuConnection('u1', {
        appKey: 'futu-app-1234',
        privateKeyPem: pair.privateKeyPem,
      }),
    ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

    await expect(
      h.service.upsertFutuConnection('u1', {
        appKey: 'futu-app-1234',
        privateKeyPem: 'not-a-valid-pem',
      }),
    ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });
  });
});
