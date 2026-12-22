import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BrokerConnectionStatus, BrokerProvider, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { BrokerSyncError, IbkrFlexError } from './broker-sync.constants';
import { BrokerCredentialCipher } from './crypto/broker-credential.cipher';
import { IbkrFlexApiError, IbkrFlexClient } from './ibkr/ibkr-flex.client';
import { BrokerConnectionService } from './broker-connection.service';

function makeService(configured = true) {
  const findFirst = jest.fn();
  const create = jest.fn();
  const update = jest.fn();
  const del = jest.fn();
  const prisma = {
    brokerConnection: { findFirst, create, update, delete: del },
  } as unknown as PrismaService;
  const portfolio = {
    getDefaultPortfolioId: jest.fn().mockResolvedValue('port-1'),
  } as unknown as PortfolioService;
  const encryptToken = jest.fn(
    (t: string, aad?: string) => `enc:${aad ?? ''}:${t}`,
  );
  const cipher = {
    isConfigured: jest.fn().mockReturnValue(configured),
    encryptToken,
    decryptToken: jest.fn((enc: string) => enc.split(':').slice(-1)[0]),
    extractLast4: jest.fn((t: string) => t.slice(-4)),
  } as unknown as BrokerCredentialCipher;
  const ibkrClient = {
    testCredentials: jest.fn(),
  } as unknown as IbkrFlexClient;

  return {
    service: new BrokerConnectionService(prisma, portfolio, cipher, ibkrClient),
    findFirst,
    create,
    update,
    del,
    encryptToken,
    ibkrClient,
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
});
