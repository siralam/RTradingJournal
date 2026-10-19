import { validate, IsOptional } from 'class-validator';
import { IsTargetNavPercent } from './is-target-nav-percent.validator';

class Dto {
  @IsTargetNavPercent()
  value!: unknown;
}

class OptionalDto {
  @IsOptional()
  @IsTargetNavPercent()
  value?: unknown;
}

async function expectValid(v: unknown): Promise<void> {
  const d = new Dto();
  d.value = v;
  const errors = await validate(d);
  expect(errors).toEqual([]);
}

async function expectInvalid(v: unknown): Promise<void> {
  const d = new Dto();
  d.value = v;
  const errors = await validate(d);
  expect(errors.length).toBeGreaterThan(0);
}

describe('IsTargetNavPercent', () => {
  describe('accepts in-range decimal strings (0.01–100, ≤2 dp)', () => {
    it.each([
      '0.01', // lower bound
      '100', // upper bound
      '100.00', // upper bound with trailing zeros
      '12.34',
      '0.10',
      '50',
      '99.99',
      '7',
    ])('"%s"', async (v) => expectValid(v));
  });

  describe('rejects', () => {
    it.each([
      ['zero (below min)', '0'],
      ['below min', '0.009'],
      ['just below min', '0.001'],
      ['above max', '100.01'],
      ['far above max', '250'],
      ['negative', '-5'],
      ['three decimals', '12.345'],
      ['scientific notation', '1e1'],
      ['number type (not a string)', 12.34],
      ['empty string', ''],
      ['null', null],
      ['undefined', undefined],
    ])('%s', async (_label, v) => expectInvalid(v));
  });

  describe('with @IsOptional()', () => {
    it('allows null (clear)', async () => {
      const d = new OptionalDto();
      d.value = null;
      const errors = await validate(d);
      expect(errors).toEqual([]);
    });

    it('allows undefined (omit)', async () => {
      const d = new OptionalDto();
      const errors = await validate(d);
      expect(errors).toEqual([]);
    });

    it('still rejects an out-of-range value', async () => {
      const d = new OptionalDto();
      d.value = '0';
      const errors = await validate(d);
      expect(errors.length).toBeGreaterThan(0);
    });
  });
});
