import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { ApiError } from '../../utils/api';
import { aiFileChatErrorMessage } from './aiFileChatError';

const fakeT = ((key: string) => key) as unknown as TFunction;

describe('aiFileChatErrorMessage', () => {
  it('maps 429 / 503 / 409 to their lines', () => {
    expect(aiFileChatErrorMessage(fakeT, new ApiError(429, 'rl'))).toBe(
      'import.ai.error.rateLimited',
    );
    expect(aiFileChatErrorMessage(fakeT, new ApiError(503, 'nc'))).toBe(
      'import.ai.error.unavailable',
    );
    expect(aiFileChatErrorMessage(fakeT, new ApiError(409, 'wip'))).toBe(
      'import.ai.error.sessionExists',
    );
  });

  it('distinguishes the 409 sub-codes (extraction A1)', () => {
    expect(
      aiFileChatErrorMessage(
        fakeT,
        new ApiError(409, 'x', { errorCode: 'CONVERSATION_TOO_LONG' }),
      ),
    ).toBe('import.ai.error.conversationTooLong');
    expect(
      aiFileChatErrorMessage(
        fakeT,
        new ApiError(409, 'x', { errorCode: 'EXTRACTION_IN_PROGRESS' }),
      ),
    ).toBe('import.ai.error.busy');
    // IMPORT_SESSION_EXISTS (or no code) still maps to the shared line.
    expect(
      aiFileChatErrorMessage(
        fakeT,
        new ApiError(409, 'x', { errorCode: 'IMPORT_SESSION_EXISTS' }),
      ),
    ).toBe('import.ai.error.sessionExists');
  });

  it('maps the file-size codes to the too-large line', () => {
    for (const code of [
      'UPLOAD_TOO_LARGE',
      'CONVERTED_TOO_LARGE',
      'FILE_TOO_LARGE',
      'XLSX_TOO_LARGE',
    ]) {
      expect(
        aiFileChatErrorMessage(
          fakeT,
          new ApiError(413, 'big', { errorCode: code }),
        ),
      ).toBe('import.ai.fileError.tooLarge');
    }
  });

  it('maps the xlsx complexity-reject code to the too-complex line', () => {
    expect(
      aiFileChatErrorMessage(
        fakeT,
        new ApiError(400, 'x', { errorCode: 'XLSX_TOO_COMPLEX' }),
      ),
    ).toBe('import.ai.fileError.tooComplex');
  });

  it('maps an unreadable file code to the unreadable line', () => {
    expect(
      aiFileChatErrorMessage(
        fakeT,
        new ApiError(400, 'bad', { errorCode: 'MALFORMED_XLSX' }),
      ),
    ).toBe('import.ai.fileError.unreadable');
  });

  it('maps the per-code 400s to their lines', () => {
    expect(
      aiFileChatErrorMessage(
        fakeT,
        new ApiError(400, 'x', { errorCode: 'TOO_MANY_FILES' }),
      ),
    ).toBe('import.ai.fileError.tooMany');
    expect(
      aiFileChatErrorMessage(
        fakeT,
        new ApiError(400, 'x', { errorCode: 'UNSUPPORTED_FILE_TYPE' }),
      ),
    ).toBe('import.ai.fileError.unsupported');
  });

  it('falls through to generic for an unknown 400 code, 502, and non-ApiError', () => {
    expect(
      aiFileChatErrorMessage(
        fakeT,
        new ApiError(400, 'x', { errorCode: 'WAT' }),
      ),
    ).toBe('import.ai.error.generic');
    expect(aiFileChatErrorMessage(fakeT, new ApiError(502, 'up'))).toBe(
      'import.ai.error.generic',
    );
    expect(aiFileChatErrorMessage(fakeT, new Error('net'))).toBe(
      'import.ai.error.generic',
    );
  });
});
