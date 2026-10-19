import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { ApiError } from '../../utils/api';
import en from '../../i18n/locales/en.json';
import {
  KNOWN_ROW_ERROR_CODES,
  importFileErrorMessage,
  importRowErrorMessage,
  parseImportFileError,
} from './importErrors';

// A fake `t` that echoes the key and any interpolation params, so we can assert
// exactly which key + values the mapper chose.
const fakeT = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}|${JSON.stringify(params)}` : key) as unknown as TFunction;

describe('parseImportFileError', () => {
  it('extracts errorCode + detail from an ApiError body', () => {
    const err = new ApiError(400, 'bad', {
      errorCode: 'MISSING_REQUIRED_COLUMN',
      detail: 'price',
    });
    expect(parseImportFileError(err)).toEqual({
      code: 'MISSING_REQUIRED_COLUMN',
      detail: 'price',
    });
  });

  it('omits detail when absent', () => {
    const err = new ApiError(400, 'bad', { errorCode: 'MALFORMED_CSV' });
    expect(parseImportFileError(err)).toEqual({
      code: 'MALFORMED_CSV',
      detail: undefined,
    });
  });

  it('falls back to UNKNOWN for a non-string errorCode', () => {
    const err = new ApiError(409, 'conflict', { errorCode: 42 });
    expect(parseImportFileError(err)).toEqual({ code: 'UNKNOWN' });
  });

  it('falls back to UNKNOWN for a non-object body', () => {
    expect(parseImportFileError(new ApiError(400, 'x', 'plain'))).toEqual({
      code: 'UNKNOWN',
    });
  });

  it('falls back to UNKNOWN for a non-ApiError value', () => {
    expect(parseImportFileError(new Error('network'))).toEqual({
      code: 'UNKNOWN',
    });
    expect(parseImportFileError(null)).toEqual({ code: 'UNKNOWN' });
  });
});

describe('importFileErrorMessage', () => {
  it('routes a known code to its own key, interpolating detail', () => {
    expect(
      importFileErrorMessage(fakeT, {
        code: 'MISSING_REQUIRED_COLUMN',
        detail: 'price',
      }),
    ).toBe('import.fileError.MISSING_REQUIRED_COLUMN|{"detail":"price"}');
  });

  it('passes an empty detail string when none is present', () => {
    expect(importFileErrorMessage(fakeT, { code: 'EMPTY_FILE' })).toBe(
      'import.fileError.EMPTY_FILE|{"detail":""}',
    );
  });

  it('routes an unknown code to the generic key, surfacing the code', () => {
    expect(importFileErrorMessage(fakeT, { code: 'WEIRD_CODE' })).toBe(
      'import.fileError.generic|{"code":"WEIRD_CODE"}',
    );
  });
});

describe('importRowErrorMessage', () => {
  it('routes a known code to its own key, interpolating the offending value', () => {
    expect(
      importRowErrorMessage(fakeT, {
        code: 'INVALID_DATE_FORMAT',
        field: 'date',
        value: '13/45/2026',
      }),
    ).toBe('import.rowError.INVALID_DATE_FORMAT|{"value":"13/45/2026"}');
  });

  it('passes an empty value when none is present', () => {
    expect(importRowErrorMessage(fakeT, { code: 'MISSING_DATE' })).toBe(
      'import.rowError.MISSING_DATE|{"value":""}',
    );
  });

  it('routes an unknown code to the generic key', () => {
    expect(importRowErrorMessage(fakeT, { code: 'NEW_BACKEND_CODE' })).toBe(
      'import.rowError.generic|{"code":"NEW_BACKEND_CODE"}',
    );
  });
});

// Drift guard: the hand-maintained code set and the `import.rowError.*` i18n
// keys must mirror each other, so a backend code added without copy (or vice
// versa) fails CI instead of silently degrading to the generic line.
describe('row-error code ↔ i18n key parity', () => {
  const i18nCodes = Object.keys(en.import.rowError).filter(
    (k) => k !== 'generic',
  );

  it('every i18n rowError code is in KNOWN_ROW_ERROR_CODES', () => {
    i18nCodes.forEach((code) =>
      expect(KNOWN_ROW_ERROR_CODES.has(code)).toBe(true),
    );
  });

  it('every KNOWN_ROW_ERROR_CODES code has an i18n entry', () => {
    KNOWN_ROW_ERROR_CODES.forEach((code) => expect(i18nCodes).toContain(code));
  });
});
