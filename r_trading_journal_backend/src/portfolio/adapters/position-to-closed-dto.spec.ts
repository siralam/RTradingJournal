import { Position } from '@prisma/client';
import { toClosedPositionDto } from './position-to-closed-dto';
import { Decimal } from '../../common/decimal';

const D = (s: string | number) => new Decimal(s);

function makeClosedPosition(overrides: Partial<Position> = {}): Position {
  return {
    id: 'pos-1',
    portfolioId: 'portfolio-1',
    ticker: 'TSLA',
    assetType: 'STOCK',
    exchange: 'NASDAQ',
    currency: 'USD',
    entryDate: new Date('2026-01-05T00:00:00.000Z'),
    exitDate: new Date('2026-02-20T00:00:00.000Z'),
    initialStopLoss: D('400'),
    currentStopLoss: null,
    tags: [],
    remarks: null,
    benchmark: null,
    targetNavPercent: null,
    cryptoAssetId: null,
    exchangeId: 'ex-us',
    canonicalSymbol: 'TSLA',
    manualPrice: null,
    manualPriceUpdatedAt: null,
    customName: null,
    currentQuantity: D(0),
    averageEntryPrice: D(0),
    realisedPnl: D('372.55'),
    lastTransactionDate: new Date('2026-02-20T00:00:00.000Z'),
    lifetimeAvgEntryPrice: D('419.994'),
    lifetimeAvgExitPrice: D('435.79'),
    openedQuantity: D('36'),
    deletedAt: null,
    createdAt: new Date('2026-01-05T00:00:00.000Z'),
    updatedAt: new Date('2026-02-20T00:00:00.000Z'),
    ...overrides,
  };
}

describe('toClosedPositionDto — lifetime aggregates', () => {
  it('maps the lifetime aggregate columns to decimal strings', () => {
    const dto = toClosedPositionDto(makeClosedPosition(), null);
    expect(dto.avgEntryPrice).toBe('419.994');
    expect(dto.avgExitPrice).toBe('435.79');
    expect(dto.openedQuantity).toBe('36');
    expect(dto.realisedPnl).toBe('372.55');
  });

  it('passes the caller-resolved asset name through; null when unknown', () => {
    expect(
      toClosedPositionDto(makeClosedPosition(), 'Tesla Inc').assetName,
    ).toBe('Tesla Inc');
    expect(
      toClosedPositionDto(makeClosedPosition(), null).assetName,
    ).toBeNull();
  });

  it('emits null (never 0) when an aggregate is unavailable', () => {
    const dto = toClosedPositionDto(
      makeClosedPosition({
        lifetimeAvgEntryPrice: null,
        lifetimeAvgExitPrice: null,
        openedQuantity: null,
      }),
      null,
    );
    expect(dto.avgEntryPrice).toBeNull();
    expect(dto.avgExitPrice).toBeNull();
    expect(dto.openedQuantity).toBeNull();
  });

  it('keeps a negative openedQuantity (short) signed', () => {
    const dto = toClosedPositionDto(
      makeClosedPosition({ openedQuantity: D('-36') }),
      null,
    );
    expect(dto.openedQuantity).toBe('-36');
  });

  it('passes benchmark prices through; null when absent', () => {
    const withBench = toClosedPositionDto(makeClosedPosition(), null, {
      atEntry: D('450.12'),
      atWindowEnd: D('478.2'),
    });
    expect(withBench.benchmarkPriceAtEntry).toBe('450.12');
    expect(withBench.benchmarkPriceAtWindowEnd).toBe('478.2');

    const noBench = toClosedPositionDto(makeClosedPosition(), null);
    expect(noBench.benchmarkPriceAtEntry).toBeNull();
    expect(noBench.benchmarkPriceAtWindowEnd).toBeNull();
  });
});
