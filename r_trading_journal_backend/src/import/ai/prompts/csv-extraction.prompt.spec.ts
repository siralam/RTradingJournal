import {
  buildCsvExtractionMessages,
  EXTRACTION_REFUSAL_PREFIX,
  renderFileContext,
} from './csv-extraction.prompt';
import { UTC_DATE_HEADER } from '../../../common/utc-date-header';
import { IMPORT_FIELDS } from '../../import.constants';
import { SUPPORTED_CURRENCIES } from '../../../portfolio/constants';

describe('renderFileContext', () => {
  it('labels each file under a "### File:" header', () => {
    const out = renderFileContext([
      { name: 'a.csv', text: 'x,y\n1,2' },
      { name: 'b.csv', text: 'p,q' },
    ]);
    expect(out).toBe('### File: a.csv\nx,y\n1,2\n\n### File: b.csv\np,q');
  });
});

describe('buildCsvExtractionMessages', () => {
  const files = [{ name: 'trades.csv', text: 'date,sym\n2024-01-01,AAPL' }];

  it('puts our rules in the system role, with the exact canonical header + currency list', () => {
    const messages = buildCsvExtractionMessages({
      files,
      instructions: ['import my trades'],
    });
    expect(messages[0].role).toBe('system');
    // Single source of truth — interpolated from the import constants.
    expect(messages[0].content).toContain(IMPORT_FIELDS.join(','));
    expect(messages[0].content).toContain(SUPPORTED_CURRENCIES.join(', '));
    // The refusal sentinel is documented in the prompt.
    expect(messages[0].content).toContain(EXTRACTION_REFUSAL_PREFIX);
  });

  it('tells the model to keep a UTC date column as UTC, never converting it', () => {
    const [system] = buildCsvExtractionMessages({ files, instructions: [] });
    // The parser reads this exact header in UTC (common/utc-date-header.ts).
    expect(system.content).toContain(
      `write "${UTC_DATE_HEADER}" instead of "date"`,
    );
    expect(system.content).toContain('NEVER convert times to another timezone');
  });

  it('puts the untrusted file text + numbered instructions in a single user message', () => {
    const messages = buildCsvExtractionMessages({
      files,
      instructions: ['import my trades', 'treat column 3 as fees'],
    });
    expect(messages).toHaveLength(2);
    expect(messages[1].role).toBe('user');
    expect(messages[1].content).toContain('### File: trades.csv');
    expect(messages[1].content).toContain('2024-01-01,AAPL');
    expect(messages[1].content).toContain('1. import my trades');
    expect(messages[1].content).toContain('2. treat column 3 as fees');
  });

  it('keeps a STABLE [system + file data] prefix across refine turns (cache-friendly)', () => {
    const turn1 = buildCsvExtractionMessages({
      files,
      instructions: ['import my trades'],
    });
    const turn2 = buildCsvExtractionMessages({
      files,
      instructions: ['import my trades', 'dates are DD/MM'],
    });
    // System rules identical; the file-data block (everything up to the
    // instruction list) identical — only the instruction tail grows.
    expect(turn2[0].content).toBe(turn1[0].content);
    const fileBlock = (content: string) =>
      content.slice(0, content.indexOf('### File: trades.csv') + 100);
    expect(fileBlock(turn2[1].content)).toBe(fileBlock(turn1[1].content));
    // The model is never re-sent a prior CSV output — there is no assistant turn
    // in the message list at all, only system rules + a single user message.
    expect(turn2.map((m) => m.role)).toEqual(['system', 'user']);
  });
});
