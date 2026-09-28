import { describe, it, expect } from 'vitest';
import { formatNumberClean } from '../../../utils/calculations';
import {
  SAMPLE_STRATEGY_TAGS,
  sampleStrategyPositions,
} from './sampleStrategyPositions';
import { sampleNvdaPosition } from './sampleRiskTrades';

describe('sample strategy positions', () => {
  const positions = sampleStrategyPositions();

  it('holds NVDA three times, one position per strategy tag', () => {
    expect(positions.map((p) => p.ticker)).toEqual(['NVDA', 'NVDA', 'NVDA']);
    expect(positions.map((p) => p.tags)).toEqual(
      SAMPLE_STRATEGY_TAGS.map((tag) => [tag.id]),
    );
    expect(new Set(positions.map((p) => p.id)).size).toBe(3);
  });

  it('prices every row at the R preview NVDA price', () => {
    const price = sampleNvdaPosition().currentPrice!;
    for (const p of positions) {
      expect(p.currentPrice!.eq(price)).toBe(true);
    }
  });

  it('gives each strategy its own size, cost and risk', () => {
    expect(positions.map((p) => formatNumberClean(p.quantity))).toEqual([
      '300',
      '520',
      '500',
    ]);
    // The strong hold has no stop, so R does not apply: a gap, never 0.
    expect(positions[0].initialStopLoss).toBeNull();
    expect(positions[0].positionSizeInR).toBeNull();
    expect(positions[0].riskInR).toBeNull();
    expect(
      positions.slice(1).map((p) => formatNumberClean(p.positionSizeInR, 2)),
    ).toEqual(['2', '1']);
  });

  it('starts the strong hold in 2023 and the trend trade in 2025, each before its last trade', () => {
    expect(positions.map((p) => p.entryDate.slice(0, 4)).slice(0, 2)).toEqual([
      '2023',
      '2025',
    ]);
    for (const p of positions) {
      expect(Date.parse(p.entryDate)).toBeLessThanOrEqual(
        Date.parse(p.lastTransactionDate!),
      );
    }
  });

  it('keeps the numbers of each position consistent', () => {
    for (const p of positions) {
      expect(p.totalPnl!.eq(p.marketValue!.minus(p.lifetimeCostBasis!))).toBe(
        true,
      );
    }
  });
});
