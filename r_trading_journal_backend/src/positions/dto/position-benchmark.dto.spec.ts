import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePositionDto } from './create-position.dto';
import { UpdatePositionDto } from './update-position.dto';
import { SUPPORTED_BENCHMARKS } from '../../common/benchmarks';
import { AssetType } from '@prisma/client';

/**
 * Targeted validation tests for the `benchmark` field on Create / Update
 * Position DTOs. Catches regressions in the @IsIn(SUPPORTED_BENCHMARKS)
 * decorator chain that the global ValidationPipe relies on.
 */
describe('Position DTO — benchmark field', () => {
  const baseStockBody = {
    ticker: 'AAPL',
    assetType: AssetType.STOCK,
    exchangeId: 'ex-us',
    canonicalSymbol: 'AAPL',
    entryDate: '2026-01-01T00:00:00.000Z',
    tags: [],
  };

  async function validateBody<T extends object>(
    cls: new () => T,
    body: Record<string, unknown>,
  ) {
    const instance = plainToInstance(cls, body);
    return validate(instance);
  }

  describe('CreatePositionDto', () => {
    it('accepts each supported benchmark', async () => {
      for (const benchmark of SUPPORTED_BENCHMARKS) {
        const errs = await validateBody(CreatePositionDto, {
          ...baseStockBody,
          benchmark,
        });
        expect(errs).toEqual([]);
      }
    });

    it('accepts omitted benchmark', async () => {
      const errs = await validateBody(CreatePositionDto, baseStockBody);
      expect(errs).toEqual([]);
    });

    it('rejects an unsupported benchmark ticker', async () => {
      const errs = await validateBody(CreatePositionDto, {
        ...baseStockBody,
        benchmark: 'NVDA',
      });
      expect(errs.length).toBeGreaterThan(0);
      const benchmarkErr = errs.find((e) => e.property === 'benchmark');
      expect(benchmarkErr).toBeDefined();
      expect(Object.keys(benchmarkErr!.constraints ?? {})).toContain('isIn');
    });
  });

  describe('UpdatePositionDto', () => {
    it('accepts a valid benchmark', async () => {
      const errs = await validateBody(UpdatePositionDto, { benchmark: 'SPY' });
      expect(errs).toEqual([]);
    });

    it('accepts explicit null (clears the field)', async () => {
      const errs = await validateBody(UpdatePositionDto, { benchmark: null });
      expect(errs).toEqual([]);
    });

    it('accepts omitted benchmark (PATCH without touching the field)', async () => {
      const errs = await validateBody(UpdatePositionDto, {});
      expect(errs).toEqual([]);
    });

    it('rejects an unsupported benchmark', async () => {
      const errs = await validateBody(UpdatePositionDto, { benchmark: 'NVDA' });
      expect(errs.length).toBeGreaterThan(0);
      const benchmarkErr = errs.find((e) => e.property === 'benchmark');
      expect(benchmarkErr).toBeDefined();
      expect(Object.keys(benchmarkErr!.constraints ?? {})).toContain('isIn');
    });
  });
});
