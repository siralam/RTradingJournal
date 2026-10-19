import type {
  AiImportSession,
  ImportAssetType,
  ImportRow,
  ImportSymbol,
} from '../../../types';
import { ZERO } from '../../../utils/decimal';
import { shiftDay } from '../../dashboard/performance/chartWindow';
import type { DemoAccount } from './demoLedger';

/** The id of the demo's one AI import. */
export const DEMO_IMPORT_SESSION_ID = 'demo-ai-import';

/** The file the demo "uploaded": only its name and size are shown. */
const DEMO_IMPORT_FILE = { filename: 'broker-trades.xlsx', bytes: 38_912 };

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The demo account's trades as an AI import, as `GET /import/ai/:id` would
 * send it: the broker's file was uploaded, the AI asked one question, and
 * every buy and sell is in the preview, ready to confirm. So the import
 * brings in exactly the account every other picture shows.
 */
export function demoImportSession(
  account: DemoAccount,
  translate: Translate,
): AiImportSession {
  const rows: ImportRow[] = account.trades.map((trade, i) => ({
    rowNumber: i + 1,
    date: trade.time,
    symbol: trade.ticker,
    assetType: importAssetType(trade.assetType),
    type: trade.side,
    quantity: trade.quantity,
    price: trade.price,
    // The demo's trades have no fees (the account's cash leaves them out).
    fees: ZERO,
    currency: trade.currency,
    remarks: null,
    errors: [],
  }));

  // One group per (ticker, asset type, currency), in the file's order. The
  // account is new, so every group makes a new position.
  const symbols = new Map<string, ImportSymbol>();
  for (const row of rows) {
    const key = `${row.symbol}|${row.assetType}|${row.currency}`;
    const known = symbols.get(key);
    if (known) {
      known.rowCount += 1;
      known.validRowCount = known.rowCount;
    } else {
      symbols.set(key, {
        symbol: row.symbol!,
        assetType: row.assetType!,
        currency: row.currency!,
        rowCount: 1,
        validRowCount: 1,
        action: 'CREATE',
      });
    }
  }

  const count = rows.length;
  const currencies = [...new Set(rows.map((row) => row.currency))];

  return {
    id: DEMO_IMPORT_SESSION_ID,
    source: 'AI',
    status: 'AWAITING_CONFIRMATION',
    timezone: 'UTC',
    positionMatching: 'MERGE',
    totalRows: count,
    errorCount: 0,
    committedCount: null,
    failureReason: null,
    rows,
    symbols: [...symbols.values()],
    ignoredColumns: [],
    createdAt: `${account.today}T08:00:00.000Z`,
    expiresAt: `${shiftDay(account.today, 1)}T08:00:00.000Z`,
    files: [DEMO_IMPORT_FILE],
    messages: [
      { role: 'user', content: translate('landing.importDemo.ask') },
      {
        role: 'assistant',
        content: translate('landing.importDemo.found', {
          count,
          symbols: symbols.size,
          currencies,
        }),
      },
      { role: 'user', content: translate('landing.importDemo.answer') },
      {
        role: 'assistant',
        content: translate('landing.importDemo.ready', { count }),
      },
    ],
  };
}

/** Import takes stocks and crypto only; the demo has nothing else. */
function importAssetType(type: string): ImportAssetType {
  if (type === 'STOCK' || type === 'CRYPTO') return type;
  throw new Error(`The demo import cannot hold a ${type} trade`);
}
