import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { VALIDATION_PIPE_OPTIONS } from '../../common/validation-pipe.options';
import { ExportTransactionsQueryDto } from './export-transactions-query.dto';

// Runs the query through the ACTUAL global pipe, so the type conversion it
// does before validating is part of the test.
const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);

function parse(query: Record<string, unknown>) {
  return pipe.transform(query, {
    type: 'query',
    metatype: ExportTransactionsQueryDto,
  }) as Promise<ExportTransactionsQueryDto>;
}

describe('ExportTransactionsQueryDto', () => {
  it('splits, trims and de-duplicates the comma form of `types`', async () => {
    const q = await parse({ types: 'cashflows, transactions,cashflows' });
    expect(q.types).toEqual(['cashflows', 'transactions']);
  });

  it('accepts the repeated form of `types`', async () => {
    const q = await parse({ types: ['transactions', 'fxConversions'] });
    expect(q.types).toEqual(['transactions', 'fxConversions']);
  });

  it.each([{}, { types: '' }, { types: ' , ' }, { types: 'positions' }])(
    'rejects a missing, empty or unknown `types`: %j',
    async (query) => {
      await expect(parse(query)).rejects.toBeInstanceOf(BadRequestException);
    },
  );

  it('keeps `merge` as the text it was sent, so "false" stays false', async () => {
    const q = await parse({ types: 'transactions', merge: 'false' });
    expect(q.merge).toBe('false');
  });

  it('rejects an unknown format and an unknown parameter', async () => {
    await expect(
      parse({ types: 'transactions', format: 'xlsx' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      parse({ types: 'transactions', page: '1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
