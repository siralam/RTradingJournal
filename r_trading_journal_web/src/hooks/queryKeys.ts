// Prefix of every closed-list query, shared by `closedAll` and `closed(...)` so
// invalidating the prefix always matches the real keys.
const POSITIONS_CLOSED = ['positions', 'closed'] as const;

export const queryKeys = {
  /** The list of crypto coins to pick from (same for every user). */
  coins: ['coins'] as const,
  transactions: {
    all: ['transactions'] as const,
    paginated: (params: {
      sortBy?: string | null;
      sortDir?: string;
      page?: number;
      pageSize?: number;
      search?: string;
      filter?: string;
      dateFrom?: string;
      dateTo?: string;
    }) => ['transactions', 'paginated', params] as const,
    byPosition: (positionId: string) =>
      ['transactions', 'byPosition', positionId] as const,
  },
  positions: {
    all: ['positions'] as const,
    open: ['positions', 'open'] as const,
    /** Prefix of every closed-list query (any params). */
    closedAll: POSITIONS_CLOSED,
    closed: (params: {
      sortBy?: string | null;
      sortDir?: string;
      page?: number;
      pageSize?: number;
      search?: string;
      filter?: string;
      dateFrom?: string;
      dateTo?: string;
      tagIds?: string[];
    }) => [...POSITIONS_CLOSED, params] as const,
    paginated: (page: number, pageSize: number, search?: string) =>
      ['positions', 'paginated', { page, pageSize, search }] as const,
  },
  portfolio: {
    metrics: ['portfolio', 'metrics'] as const,
    // Whole-portfolio series.
    navHistory: (params: { from: string; to: string }) =>
      ['portfolio', 'navHistory', params] as const,
    // One tag's basket series. Its own `'basket'` segment keeps it a DIFFERENT
    // cache entry from `navHistory` even when `tag` is null (the disabled
    // hook) — a shared key would let the basket hook's options (disabled,
    // tag-less queryFn) take over the portfolio query. Both share the
    // `['portfolio','navHistory']` prefix, so a blanket invalidation still
    // clears both.
    basketHistory: (params: { from: string; to: string; tag: string | null }) =>
      ['portfolio', 'navHistory', 'basket', params] as const,
  },
  benchmarkHistory: {
    // Symbols sorted by the hook so a pure selection reorder (slot colors are
    // a UI concern) never refetches the same data set.
    byWindow: (params: { symbols: string[]; from: string; to: string }) =>
      ['benchmarkHistory', params] as const,
  },
  cashflows: {
    all: ['cashflows'] as const,
    paginated: (params: {
      sortBy?: string | null;
      sortDir?: string;
      page?: number;
      pageSize?: number;
      search?: string;
      filter?: string;
      dateFrom?: string;
      dateTo?: string;
    }) => ['cashflows', 'paginated', params] as const,
  },
  fxConversions: {
    all: ['fxConversions'] as const,
    paginated: (params: {
      sortBy?: string | null;
      sortDir?: string;
      page?: number;
      pageSize?: number;
      search?: string;
      currency?: string;
      dateFrom?: string;
      dateTo?: string;
    }) => ['fxConversions', 'paginated', params] as const,
  },
  tags: {
    all: ['tags'] as const,
  },
  notifications: {
    all: ['notifications'] as const,
  },
  import: {
    /** The latest actionable session (re-entry restore). */
    latest: ['import', 'latest'] as const,
    /** A specific session — also the commit-progress poll key. */
    session: (id: string) => ['import', 'session', id] as const,
    /** An AI chat session (the conversation + files) — resume. */
    aiSession: (id: string) => ['import', 'aiSession', id] as const,
  },
  roadmap: ['roadmap'] as const,
  userSettings: {
    all: ['userSettings'] as const,
  },
  auth: {
    profile: ['auth', 'profile'] as const,
  },
  recurringCashflows: {
    all: ['recurringCashflows'] as const,
  },
  recurringFxConversions: {
    all: ['recurringFxConversions'] as const,
  },
  batchPrices: {
    all: ['batchPrices'] as const,
    byTickers: (
      tickers: Array<{
        assetType: string;
        ticker: string;
        cryptoAssetId?: string;
      }>,
    ) => ['batchPrices', tickers] as const,
  },
  fxRates: {
    all: ['fxRates'] as const,
    byBase: (baseCurrency: string) => ['fxRates', baseCurrency] as const,
  },
  ticker: {
    all: ['ticker'] as const,
    stock: (symbol: string) => ['ticker', 'stock', symbol] as const,
    crypto: (ticker: string, cryptoAssetId: string) =>
      ['ticker', 'crypto', ticker, cryptoAssetId] as const,
  },
  llm: {
    models: ['llm', 'models'] as const,
  },
  brokerSync: {
    all: ['brokerSync'] as const,
    connections: ['brokerSync', 'connections'] as const,
    connection: ['brokerSync', 'connection'] as const,
    runsAll: ['brokerSync', 'runs'] as const,
    runs: (params?: { provider?: string; page?: number; pageSize?: number }) =>
      ['brokerSync', 'runs', params ?? {}] as const,
    pendingAll: ['brokerSync', 'pending'] as const,
    pending: (params?: {
      provider?: string;
      status?: string;
      recordKind?: string;
      syncRunId?: string;
      hasErrors?: boolean;
      page?: number;
      pageSize?: number;
    }) => ['brokerSync', 'pending', params ?? {}] as const,
  },
};
