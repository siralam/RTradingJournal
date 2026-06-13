import type { Locale } from '../../common/locale';

/**
 * In-app notification copy for import completion, rendered in the recipient's
 * language at creation time (ADR-40). Title + body are plain strings; the
 * frontend bell shows them verbatim. `url` points at the import page so the
 * user can review the result.
 */
export interface ImportNotificationContent {
  title: string;
  body: string;
}

export function renderImportSuccessNotification(
  locale: Locale,
  committedCount: number,
): ImportNotificationContent {
  switch (locale) {
    case 'zh-TW':
      return {
        title: '匯入完成',
        body: `已成功匯入 ${committedCount} 筆交易。`,
      };
    case 'en':
    default:
      return {
        title: 'Import complete',
        body:
          committedCount === 1
            ? '1 transaction was imported.'
            : `${committedCount} transactions were imported.`,
      };
  }
}

export function renderImportFailureNotification(
  locale: Locale,
): ImportNotificationContent {
  switch (locale) {
    case 'zh-TW':
      return {
        title: '匯入失敗',
        body: '您的匯入未能完成。請開啟匯入頁面查看詳情並重試。',
      };
    case 'en':
    default:
      return {
        title: 'Import failed',
        body: 'Your import could not be completed. Open the import page to see the details and try again.',
      };
  }
}
