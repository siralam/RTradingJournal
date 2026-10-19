import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { ApiError } from '../../utils/api';
import { chatErrorMessage } from './aiChatError';

// A fake `t` that echoes the key, so we can assert which i18n key was chosen.
const fakeT = ((key: string) => key) as unknown as TFunction;

describe('chatErrorMessage', () => {
  it('maps a plain 429 (rate limited) to the rate-limit line', () => {
    expect(chatErrorMessage(fakeT, new ApiError(429, 'rl'))).toBe(
      'import.ai.error.rateLimited',
    );
  });

  it('maps a 429 AI_USAGE_CAP_REACHED to the cap line (not the retryable rate-limit line)', () => {
    expect(
      chatErrorMessage(
        fakeT,
        new ApiError(429, 'capped', { errorCode: 'AI_USAGE_CAP_REACHED' }),
      ),
    ).toBe('import.ai.usageCapReached');
  });

  it('maps 503 (not configured) to the unavailable line', () => {
    expect(chatErrorMessage(fakeT, new ApiError(503, 'nc'))).toBe(
      'import.ai.error.unavailable',
    );
  });

  it('maps 400 (bad model) to the bad-model line', () => {
    expect(chatErrorMessage(fakeT, new ApiError(400, 'bad'))).toBe(
      'import.ai.error.badModel',
    );
  });

  it('maps 502 and other statuses to the generic line', () => {
    expect(chatErrorMessage(fakeT, new ApiError(502, 'upstream'))).toBe(
      'import.ai.error.generic',
    );
    expect(chatErrorMessage(fakeT, new ApiError(500, 'boom'))).toBe(
      'import.ai.error.generic',
    );
  });

  it('maps a non-ApiError (e.g. dropped network) to the generic line', () => {
    expect(chatErrorMessage(fakeT, new Error('network'))).toBe(
      'import.ai.error.generic',
    );
    expect(chatErrorMessage(fakeT, null)).toBe('import.ai.error.generic');
  });
});
