import type { Locale } from '../../../common/locale';

/**
 * The assistant chat bubble for one AI-extraction turn, rendered in the user's
 * language at creation time (same as notifications / ADR-40). The bubble is a
 * SHORT status line — the parsed data itself is NEVER echoed into the chat
 * (owner's explicit rule); it appears only in the right-hand preview pane.
 *
 * The model's raw CSV output never reaches here. On success we summarise counts;
 * on a refusal we relay the model's short reason; the other cases are fixed copy.
 */

/** Success: a preview was produced. `totalRows` = rows parsed, `errorCount` =
 * rows that need attention (will be skipped on commit). */
export function renderExtractionSuccess(
  locale: Locale,
  totalRows: number,
  errorCount: number,
): string {
  switch (locale) {
    case 'zh-TW': {
      const base = `已解析 ${totalRows} 筆交易，請查看右側預覽。`;
      return errorCount > 0 ? `${base}其中 ${errorCount} 筆需要您注意。` : base;
    }
    case 'en':
    default: {
      const noun = totalRows === 1 ? 'transaction' : 'transactions';
      const base = `I've parsed ${totalRows} ${noun} — see the preview on the right.`;
      return errorCount > 0
        ? `${base} ${errorCount} of them need your attention.`
        : base;
    }
  }
}

/** Refusal: the model declined (prompt injection, or no usable data). `reason`
 * is the model's own short message (after the `ERROR:` sentinel), relayed as-is. */
export function renderExtractionRefusal(
  locale: Locale,
  reason: string,
): string {
  const trimmed = reason.trim();
  switch (locale) {
    case 'zh-TW':
      return trimmed
        ? `我無法從您的檔案擷取交易資料：${trimmed}`
        : '我無法從您的檔案擷取交易資料。';
    case 'en':
    default:
      return trimmed
        ? `I couldn't extract transactions from your files: ${trimmed}`
        : "I couldn't extract transactions from your files.";
  }
}

/** No transaction rows were found in an otherwise-parseable result. */
export function renderExtractionNoData(locale: Locale): string {
  switch (locale) {
    case 'zh-TW':
      return '我在資料中找不到可匯入的交易。請確認檔案內容，或告訴我交易資料的位置。';
    case 'en':
    default:
      return "I didn't find any transactions to import in the data. Please check the files, or tell me where the transactions are.";
  }
}

/** The reply was cut off at the output-token limit — never parse a partial CSV. */
export function renderExtractionTruncated(locale: Locale): string {
  switch (locale) {
    case 'zh-TW':
      return '資料量太大，AI 擷取無法完整輸出。請將檔案拆分成較小的檔案，或改用 CSV 匯入功能。';
    case 'en':
    default:
      return 'The data is too large for AI extraction to return in full. Please split it into smaller files, or use the CSV importer instead.';
  }
}

/** A system / parse failure (the model produced something we could not parse, or
 * an upstream error). Retryable. */
export function renderExtractionError(locale: Locale): string {
  switch (locale) {
    case 'zh-TW':
      return '擷取資料時發生問題。請再試一次，或調整您的指示。';
    case 'en':
    default:
      return 'Something went wrong while extracting the data. Please try again, or rephrase your instruction.';
  }
}
