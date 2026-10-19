import { validate } from 'class-validator';
import { IsOptional } from 'class-validator';
import { IsDecimalString } from './is-decimal-string.validator';

class Dto {
  @IsDecimalString()
  value!: unknown;
}

class OptionalDto {
  @IsOptional()
  @IsDecimalString()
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

describe('IsDecimalString', () => {
  describe('accepts', () => {
    it.each([
      '0',
      '123',
      '123.45',
      '-123.45',
      '0.0001',
      '.5',
      '-.5',
      '00123.4500',
      '9'.repeat(35),
      `${'9'.repeat(35)}.${'9'.repeat(30)}`,
    ])('"%s"', async (v) => expectValid(v));
  });

  describe('rejects', () => {
    it.each([
      ['empty string', ''],
      ['whitespace', ' '],
      ['trailing whitespace', '1.0 '],
      ['scientific notation', '1e5'],
      ['uppercase scientific', '1E5'],
      ['leading plus', '+1.0'],
      ['lone minus', '-'],
      ['lone dot', '.'],
      ['comma grouping', '1,000'],
      ['double decimal', '1.0.0'],
      ['hex', '0x1F'],
      ['infinity', 'Infinity'],
      ['NaN', 'NaN'],
      ['number type', 1.5],
      ['null', null],
      ['undefined', undefined],
      ['object', {}],
      ['array', ['1.0']],
      ['boolean', true],
      ['integer overflow (36 digits)', '9'.repeat(36)],
      ['fractional overflow (31 digits)', `1.${'9'.repeat(31)}`],
    ])('%s', async (_label, v) => expectInvalid(v));
  });

  describe('with @IsOptional()', () => {
    it('allows null', async () => {
      const d = new OptionalDto();
      d.value = null;
      const errors = await validate(d);
      expect(errors).toEqual([]);
    });

    it('allows undefined', async () => {
      const d = new OptionalDto();
      const errors = await validate(d);
      expect(errors).toEqual([]);
    });

    it('still rejects invalid strings', async () => {
      const d = new OptionalDto();
      d.value = '1e5';
      const errors = await validate(d);
      expect(errors.length).toBeGreaterThan(0);
    });
  });
});
