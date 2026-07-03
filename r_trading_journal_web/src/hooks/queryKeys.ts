export const queryKeys = {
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
    closed: (params: {
      sortBy?: string | null;
      sortDir?: string;
      page?: number;
      pageSize?: number;
      search?: string;
      filter?: string;
      dateFrom?: string;
      dateTo?: string;
    }) => ['positions', 'closed', params] as const,
    paginated: (page: number, pageSize: number, search?: string) =>
      ['positions', 'paginated', { page, pageSize, search }] as const,
  },
  portfolio: {
    metrics: ['portfolio', 'metrics'] as const,
    // `tag` null = whole-portfolio series; a tag id = that tag's basket series.
    // Both share the `['portfolio','navHistory']` prefix so a blanket
    // invalidation still clears both.
    navHistory: (params: { from: string; to: string; tag?: string | null }) =>
      ['portfolio', 'navHistory', params] as const,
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
  admin: {
    /** Prefix key — admin mutations invalidate this whole subtree. */
    all: ['admin'] as const,
    users: (params: { page: number; pageSize: number; search: string }) =>
      ['admin', 'users', params] as const,
    userDetail: (id: string) => ['admin', 'user', id] as const,
    roles: ['admin', 'roles'] as const,
    entitlementCatalog: ['admin', 'entitlementCatalog'] as const,
    aiUsage: (params: {
      month: string | null;
      page: number;
      pageSize: number;
    }) => ['admin', 'aiUsage', params] as const,
  },
};
