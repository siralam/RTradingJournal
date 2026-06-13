import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { ApiError } from '../../utils/api';
import { importFileErrorMessage, parseImportFileError } from './importErrors';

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
        code: 'UNKNOWN_COLUMN',
        detail: 'foo',
      }),
    ).toBe('import.fileError.UNKNOWN_COLUMN|{"detail":"foo"}');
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
