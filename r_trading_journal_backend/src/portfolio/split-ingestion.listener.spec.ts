import { Test, TestingModule } from '@nestjs/testing';
import { SplitIngestionListener } from './split-ingestion.listener';
import { PrismaService } from '../prisma/prisma.service';

const mockPrisma = {
  position: { findMany: jest.fn() },
  $transaction: jest.fn(),
};

describe('SplitIngestionListener', () => {
  let listener: SplitIngestionListener;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.$transaction.mockResolvedValue(undefined);
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        SplitIngestionListener,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();
    listener = moduleRef.get(SplitIngestionListener);
  });

  it('recomputes open positions matching canonicalSymbol OR legacy null+ticker', async () => {
    mockPrisma.position.findMany.mockResolvedValue([
      { id: 'p1' },
      { id: 'p2' },
    ]);

    await listener.onSplitIngested({
      ticker: 'AAPL',
      earliestExDate: '2026-06-01',
    });

    const calls = mockPrisma.position.findMany.mock.calls as Array<
      [{ where: Record<string, unknown> }]
    >;
    expect(calls[0][0].where).toMatchObject({
      assetType: 'STOCK',
      deletedAt: null,
      OR: [
        { canonicalSymbol: 'AAPL' },
        { canonicalSymbol: null, ticker: 'AAPL' },
      ],
    });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('continues past a per-position recompute failure (best-effort)', async () => {
    mockPrisma.position.findMany.mockResolvedValue([
      { id: 'p1' },
      { id: 'p2' },
    ]);
    mockPrisma.$transaction
      .mockRejectedValueOnce(new Error('recompute boom'))
      .mockResolvedValueOnce(undefined);

    await expect(
      listener.onSplitIngested({
        ticker: 'AAPL',
        earliestExDate: '2026-06-01',
      }),
    ).resolves.toBeUndefined();
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('no positions → no transactions', async () => {
    await listener.onSplitIngested({
      ticker: 'ZZZZ',
      earliestExDate: '2026-06-01',
    });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('swallows a pre-loop findMany failure (emitter does not await the handler)', async () => {
    mockPrisma.position.findMany.mockRejectedValue(new Error('db down'));

    // Must resolve, not reject — an escaping rejection would be an unhandled
    // promise rejection since @nestjs/event-emitter does not await @OnEvent.
    await expect(
      listener.onSplitIngested({
        ticker: 'AAPL',
        earliestExDate: '2026-06-01',
      }),
    ).resolves.toBeUndefined();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });
});
