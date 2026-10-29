import type { Locale } from '../common/locale';
import { exportFileName } from '@rtj/shared';
import { UTC_DATE_HEADER } from '../common/utc-date-header';
import { toCsv, type CsvColumn, type CsvFile } from './csv';
import type {
  ExportPerformanceResponseDto,
  PerformanceExportRowDto,
} from './dto';

/**
 * The remark texts, in the user's language. A CSV file is read by a person,
 * so the server writes this text (like an email); the JSON response carries
 * the same facts as plain fields (`anchorDate`, `dayComplete`, `today`).
 */
const REMARKS: Record<
  Locale,
  {
    startsHere: string;
    startsAt: (day: string) => string;
    gap: string;
    todayLive: (at: string) => string;
    todayLastClose: string;
    staleFx: (asOf: string | null) => string;
  }
> = {
  en: {
    startsHere:
      "Starting point: P&L and return are measured from this day's close.",
    startsAt: (day) => `P&L and return are measured from the close of ${day}.`,
    gap: 'No data for this day (a price or FX rate is missing).',
    todayLive: (at) =>
      `Today is not complete yet: measured with live prices at the time of export (${at}).`,
    todayLastClose:
      'Today is not complete yet: live prices were unavailable, so the last closing prices are used.',
    staleFx: (asOf) =>
      asOf === null
        ? 'The live FX service was down, so older FX rates are used.'
        : `The live FX service was down, so FX rates from ${asOf} are used.`,
  },
  'zh-TW': {
    startsHere: '起點：損益和報酬由此日收盤起計算。',
    startsAt: (day) => `損益和報酬由 ${day} 收盤起計算。`,
    gap: '此日沒有數據（缺少價格或匯率）。',
    todayLive: (at) => `今日尚未完結：以匯出時（${at}）的即時價格計算。`,
    todayLastClose:
      '今日尚未完結：即時價格暫時無法取得，因此使用上一個收盤價。',
    staleFx: (asOf) =>
      asOf === null
        ? '即時匯率服務當時無法使用，因此使用較舊的匯率。'
        : `即時匯率服務當時無法使用，因此使用 ${asOf} 的匯率。`,
  },
};

/**
 * One CSV file of the performance export: `date (UTC), nav, pnl, twrrReturn,
 * currency, remarks`. The days are UTC days, like every export date. A gap
 * day keeps its date with empty values.
 */
export function buildPerformanceCsv(
  data: ExportPerformanceResponseDto,
  locale: Locale,
  stamp: string,
): CsvFile {
  const text = REMARKS[locale];
  // Gap rows can come before it, so the starting point is stated on the
  // first row that has values.
  const firstValued = data.data.findIndex((r) => r.nav !== null);
  const remarksOf = (row: PerformanceExportRowDto, index: number) => {
    const parts: string[] = [];
    if (index === firstValued && data.anchorDate !== null) {
      parts.push(
        data.anchorDate === row.date
          ? text.startsHere
          : text.startsAt(data.anchorDate),
      );
    }
    if (row.nav === null) parts.push(text.gap);
    if (!row.dayComplete && data.today !== null) {
      if (data.today.valuation === 'live') {
        parts.push(text.todayLive(data.generatedAt));
        if (data.today.fxRatesStale === true) {
          parts.push(text.staleFx(data.today.fxRatesAsOf));
        }
      } else {
        parts.push(text.todayLastClose);
      }
    }
    return parts.length > 0 ? parts.join(' ') : null;
  };

  type Row = PerformanceExportRowDto & { index: number };
  const columns: CsvColumn<Row>[] = [
    { header: UTC_DATE_HEADER, kind: 'text', value: (r) => r.date },
    { header: 'nav', kind: 'decimal', value: (r) => r.nav },
    { header: 'pnl', kind: 'decimal', value: (r) => r.pnl },
    { header: 'twrrReturn', kind: 'decimal', value: (r) => r.twrrReturn },
    { header: 'currency', kind: 'text', value: () => data.currency },
    { header: 'remarks', kind: 'text', value: (r) => remarksOf(r, r.index) },
  ];
  return {
    filename: exportFileName('performance', stamp),
    body: toCsv(
      columns,
      data.data.map((row, index) => ({ ...row, index })),
    ),
  };
}
