import { BadRequestException } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import { THROTTLER_NAMES } from '../common/throttler.config';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import type { ExportTransactionsQueryDto } from './dto';
import { ExportController } from './export.controller';
import type { ExportService } from './export.service';

// @nestjs/throttler's metadata keys (it does not export them).
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

describe('ExportController — rate limit', () => {
  // Reading decorator metadata off the method references; they are never
  // invoked here, so the unbound-method concern does not apply.
  /* eslint-disable @typescript-eslint/unbound-method */
  const handlers = [
    ['transactions', ExportController.prototype.exportTransactions],
    ['performance', ExportController.prototype.exportPerformance],
  ] as const;
  /* eslint-enable @typescript-eslint/unbound-method */

  it.each(handlers)(
    'the %s export overrides every registered throttler',
    (_name, handler) => {
      // A name that is not registered is dropped with no error, and a
      // registered one left out keeps its global default (5 per 15 min).
      const named = THROTTLER_NAMES.filter(
        (name) =>
          Reflect.getMetadata(THROTTLER_LIMIT + name, handler) !== undefined,
      );
      expect(named).toEqual(THROTTLER_NAMES);
    },
  );

  it.each(handlers)(
    'the %s export is limited per user, after the auth guard',
    (_name, handler) => {
      const classGuards: unknown[] =
        (Reflect.getMetadata('__guards__', ExportController) as unknown[]) ??
        [];
      const methodGuards: unknown[] =
        (Reflect.getMetadata('__guards__', handler) as unknown[]) ?? [];
      expect(classGuards).toContain(JwtOrApiTokenGuard);
      expect(methodGuards).toContain(UserThrottlerGuard);
    },
  );
});

describe('ExportController — transactions response', () => {
  function setup() {
    const service = {
      exportTransactions: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
      exportTransactionsCsv: jest.fn().mockResolvedValue({
        filename: 'r_trading_journal_transactions_positions_20261020.csv',
        body: '\uFEFFdate\r\n',
      }),
    };
    const headers: Record<string, string> = {};
    const reply: { header: jest.Mock } = { header: jest.fn() };
    reply.header.mockImplementation((name: string, value: string) => {
      headers[name] = value;
      return reply;
    });
    const controller = new ExportController(
      service as unknown as ExportService,
    );
    const req = { user: { id: 'u1' } } as AuthenticatedRequest;
    const call = (query: Partial<ExportTransactionsQueryDto>) =>
      controller.exportTransactions(
        req,
        { types: ['transactions'], ...query } as ExportTransactionsQueryDto,
        reply as unknown as FastifyReply,
      );
    return { service, headers, call };
  }

  it('sends CSV as a download that no cache keeps', async () => {
    const { service, headers, call } = setup();
    const body = await call({ format: 'csv', from: '2026-01-01' });
    expect(body).toBe('\uFEFFdate\r\n');
    expect(headers).toEqual({
      'Cache-Control': 'private, no-store',
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition':
        'attachment; filename="r_trading_journal_transactions_positions_20261020.csv"',
    });
    expect(service.exportTransactionsCsv).toHaveBeenCalledWith(
      'u1',
      { types: ['transactions'], from: '2026-01-01', to: null },
      false,
    );
  });

  it('returns JSON by default, also never cached', async () => {
    const { service, headers, call } = setup();
    await expect(call({})).resolves.toEqual({ timezone: 'UTC' });
    expect(headers).toEqual({ 'Cache-Control': 'private, no-store' });
    expect(service.exportTransactions).toHaveBeenCalledWith('u1', {
      types: ['transactions'],
      from: null,
      to: null,
    });
  });

  it('passes merge=true to the CSV export and refuses it for JSON', async () => {
    const { service, call } = setup();
    await call({ format: 'csv', merge: 'true' });
    const [, , merge] = service.exportTransactionsCsv.mock.calls[0] as [
      string,
      unknown,
      boolean,
    ];
    expect(merge).toBe(true);
    await expect(call({ merge: 'true' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('ExportController — performance response', () => {
  it('passes the dates through and sends CSV as an uncached download', async () => {
    const service = {
      exportPerformance: jest.fn(),
      exportPerformanceCsv: jest.fn().mockResolvedValue({
        filename: 'r_trading_journal_performance_history_20261020.csv',
        body: 'csv',
      }),
    };
    const headers: Record<string, string> = {};
    const reply: { header: jest.Mock } = { header: jest.fn() };
    reply.header.mockImplementation((name: string, value: string) => {
      headers[name] = value;
      return reply;
    });
    const controller = new ExportController(
      service as unknown as ExportService,
    );
    const body = await controller.exportPerformance(
      { user: { id: 'u1' } } as AuthenticatedRequest,
      { from: '2025-12-31', format: 'csv' },
      reply as unknown as FastifyReply,
    );
    expect(body).toBe('csv');
    expect(service.exportPerformanceCsv).toHaveBeenCalledWith('u1', {
      from: '2025-12-31',
      to: null,
    });
    expect(headers).toMatchObject({
      'Cache-Control': 'private, no-store',
      'Content-Type': 'text/csv; charset=utf-8',
    });
  });

  it('returns JSON by default, never cached', async () => {
    const service = {
      exportPerformance: jest.fn().mockResolvedValue({ data: [] }),
      exportPerformanceCsv: jest.fn(),
    };
    const headers: Record<string, string> = {};
    const reply: { header: jest.Mock } = { header: jest.fn() };
    reply.header.mockImplementation((name: string, value: string) => {
      headers[name] = value;
      return reply;
    });
    const controller = new ExportController(
      service as unknown as ExportService,
    );
    await expect(
      controller.exportPerformance(
        { user: { id: 'u1' } } as AuthenticatedRequest,
        {},
        reply as unknown as FastifyReply,
      ),
    ).resolves.toEqual({ data: [] });
    expect(service.exportPerformance).toHaveBeenCalledWith('u1', {
      from: null,
      to: null,
    });
    expect(service.exportPerformanceCsv).not.toHaveBeenCalled();
    expect(headers).toEqual({ 'Cache-Control': 'private, no-store' });
  });
});
