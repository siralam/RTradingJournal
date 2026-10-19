import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BenchmarkHistoryQueryDto } from './benchmark-history.dto';

/**
 * Targeted validation tests for the CSV `symbols` @Transform + @IsIn chain
 * the global ValidationPipe relies on for `GET /market/benchmark-history`.
 */
describe('BenchmarkHistoryQueryDto', () => {
  async function validateQuery(query: Record<string, unknown>) {
    const instance = plainToInstance(BenchmarkHistoryQueryDto, query);
    return { instance, errors: await validate(instance) };
  }

  const dates = { from: '2026-01-01', to: '2026-01-31' };

  it('splits a CSV into uppercase symbols', async () => {
    const { instance, errors } = await validateQuery({
      symbols: 'spy, qqq,BTC',
      ...dates,
    });
    expect(errors).toEqual([]);
    expect(instance.symbols).toEqual(['SPY', 'QQQ', 'BTC']);
  });

  it('rejects a symbol outside the whitelist', async () => {
    const { errors } = await validateQuery({ symbols: 'SPY,NVDA', ...dates });
    const err = errors.find((e) => e.property === 'symbols');
    expect(err).toBeDefined();
    expect(Object.keys(err!.constraints ?? {})).toContain('isIn');
  });

  it('rejects an empty symbols list', async () => {
    const { errors } = await validateQuery({ symbols: ' , ', ...dates });
    const err = errors.find((e) => e.property === 'symbols');
    expect(err).toBeDefined();
  });

  it('rejects missing from/to', async () => {
    const { errors } = await validateQuery({ symbols: 'SPY' });
    expect(errors.map((e) => e.property).sort()).toEqual(['from', 'to']);
  });
});
