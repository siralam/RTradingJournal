import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePositionDto } from './create-position.dto';
import { UpdatePositionDto } from './update-position.dto';
import { AssetType } from '@prisma/client';

/**
 * Targeted validation tests for the `targetNavPercent` field on Create / Update
 * Position DTOs — confirms the @IsTargetNavPercent decorator chain (0.01–100,
 * ≤2 dp) is actually wired onto both DTOs the global ValidationPipe runs. The
 * rule itself is exhaustively covered in the validator's own spec.
 */
describe('Position DTO — targetNavPercent field', () => {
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
    it('accepts a valid target', async () => {
      const errs = await validateBody(CreatePositionDto, {
        ...baseStockBody,
        targetNavPercent: '12.34',
      });
      expect(errs).toEqual([]);
    });

    it('accepts omitted target', async () => {
      const errs = await validateBody(CreatePositionDto, baseStockBody);
      expect(errs).toEqual([]);
    });

    it('rejects an out-of-range target', async () => {
      const errs = await validateBody(CreatePositionDto, {
        ...baseStockBody,
        targetNavPercent: '150',
      });
      const err = errs.find((e) => e.property === 'targetNavPercent');
      expect(err).toBeDefined();
      expect(Object.keys(err!.constraints ?? {})).toContain(
        'isTargetNavPercent',
      );
    });

    it('rejects more than 2 decimal places', async () => {
      const errs = await validateBody(CreatePositionDto, {
        ...baseStockBody,
        targetNavPercent: '12.345',
      });
      const err = errs.find((e) => e.property === 'targetNavPercent');
      expect(err).toBeDefined();
    });
  });

  describe('UpdatePositionDto', () => {
    it('accepts a valid target', async () => {
      const errs = await validateBody(UpdatePositionDto, {
        targetNavPercent: '0.01',
      });
      expect(errs).toEqual([]);
    });

    it('accepts explicit null (clears the field)', async () => {
      const errs = await validateBody(UpdatePositionDto, {
        targetNavPercent: null,
      });
      expect(errs).toEqual([]);
    });

    it('accepts omitted target (PATCH without touching the field)', async () => {
      const errs = await validateBody(UpdatePositionDto, {});
      expect(errs).toEqual([]);
    });

    it('rejects an out-of-range target', async () => {
      const errs = await validateBody(UpdatePositionDto, {
        targetNavPercent: '0',
      });
      const err = errs.find((e) => e.property === 'targetNavPercent');
      expect(err).toBeDefined();
    });
  });
});
