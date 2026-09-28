import { describe, it, expect, vi } from 'vitest';
import { queryKeys } from '../../../hooks/queryKeys';
import {
  closedReturnR,
  formatNumberClean,
  formatReturnR,
} from '../../../utils/calculations';
import { sampleMetrics } from './sampleDashboard';
import { createSampleQueryClient } from './sampleQueryClient';
import {
  SAMPLE_FX_RATES,
  SAMPLE_R_VALUE,
  sampleBtcPosition,
  sampleNvdaPosition,
  sampleRiskAnswer,
  sampleToyotaPosition,
} from './sampleRiskTrades';

describe('sample R trades', () => {
  it('uses 1% of the hero dashboard NAV as 1R', () => {
    expect(SAMPLE_R_VALUE.eq(sampleMetrics().nav.div(100))).toBe(true);
  });

  it('sizes NVDA at 1R and BTC at 1.2R', () => {
    const size = (r: ReturnType<typeof sampleNvdaPosition>) =>
      formatNumberClean(r.positionSizeInR, 2);
    expect(size(sampleNvdaPosition())).toBe('1');
    expect(size(sampleBtcPosition())).toBe('1.2');
  });

  it('shows the Toyota loss, in yen, as −1.0R', () => {
    const r = closedReturnR(
      sampleToyotaPosition(),
      'USD',
      SAMPLE_FX_RATES,
      SAMPLE_R_VALUE,
    );
    expect(formatReturnR(r)).toBe('−1.0R');
  });

  it('keeps the numbers of each trade consistent', () => {
    for (const p of [sampleNvdaPosition(), sampleBtcPosition()]) {
      expect(p.totalPnl!.eq(p.marketValue!.minus(p.lifetimeCostBasis!))).toBe(
        true,
      );
    }
    const toyota = sampleToyotaPosition();
    expect(toyota.exitDate).toBe(toyota.lastTransactionDate);
    expect(Date.parse(toyota.entryDate)).toBeLessThan(
      Date.parse(toyota.lastTransactionDate!),
    );
  });
});

describe('the R sample query client', () => {
  const realFetch = vi.fn(() => Promise.reject(new Error('reached the API')));

  it('answers the settings query and fails any other, without fetching', async () => {
    const client = createSampleQueryClient(sampleRiskAnswer);
    const settings = await client.fetchQuery({
      queryKey: queryKeys.userSettings.all,
      queryFn: realFetch,
    });
    expect(settings).toMatchObject({ timezone: 'UTC', currency: 'USD' });
    await expect(
      client.fetchQuery({
        queryKey: queryKeys.portfolio.metrics,
        queryFn: realFetch,
      }),
    ).rejects.toThrow('No sample data for query');
    expect(realFetch).not.toHaveBeenCalled();
  });
});
