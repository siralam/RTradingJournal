import type { TFunction } from 'i18next';
import { ApiError } from '../../utils/api';

/**
 * Map an LLM chat send failure to a friendly, translated line. 429 (free models
 * throttle often) and 503 (not configured) get specific guidance; 400 points the
 * user at the model picker. Every OTHER status — including 502 upstream-provider
 * failures — and any non-`ApiError` (e.g. a dropped network) fall through to the
 * generic line on purpose. Extracted (mirrors `importErrors.ts`) so the
 * status→i18n-key mapping is unit-testable away from the component.
 */
export function chatErrorMessage(t: TFunction, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      // Two distinct 429s: the monthly AI cost cap vs the provider rate limit
      // (ADR-44). The cap is not retryable — give the specific copy.
      const code = (error.details as { errorCode?: string } | null)?.errorCode;
      if (code === 'AI_USAGE_CAP_REACHED')
        return t('import.ai.usageCapReached');
      return t('import.ai.error.rateLimited');
    }
    if (error.status === 503) return t('import.ai.error.unavailable');
    if (error.status === 400) return t('import.ai.error.badModel');
  }
  return t('import.ai.error.generic');
}
