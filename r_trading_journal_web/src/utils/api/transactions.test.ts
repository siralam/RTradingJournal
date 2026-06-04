import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getTransactionsByPosition,
  getTransactionsPaginated,
} from './transactions';
import * as client from './client';
import type { WireTransaction } from './parsers';

vi.mock('./client', () => ({
  apiClient: vi.fn(),
}));

const mockApiClient = vi.mocked(client.apiClient);

const wireTransaction: WireTransaction = {
  id: 't1',
  positionId: 'pos-1',
  type: 'BUY',
  ticker: 'AAPL',
  assetType: 'STOCK',
  currency: 'USD',
  assetName: 'Apple Inc.',
  date: '2026-04-01T00:00:00.000Z',
  quantity: '10',
  price: '150.5',
  fees: '1.99',
  amount: '1506.99',
  remarks: undefined,
  tags: [],
  createdAt: '2026-04-01T00:00:00.000Z',
};

describe('getTransactionsByPosition', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls the correct endpoint with the given positionId', async () => {
    mockApiClient.mockResolvedValue([]);
    await getTransactionsByPosition('pos-1');
    expect(mockApiClient).toHaveBeenCalledWith(
      '/transactions/by-position/pos-1',
    );
  });

  it('parses and returns the array of transactions', async () => {
    mockApiClient.mockResolvedValue([wireTransaction]);
    const result = await getTransactionsByPosition('pos-1');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('t1');
    expect(result[0].positionId).toBe('pos-1');
    expect(result[0].quantity?.toFixed()).toBe('10');
    expect(result[0].price?.toFixed()).toBe('150.5');
    expect(result[0].fees.toFixed()).toBe('1.99');
    expect(result[0].amount.toFixed()).toBe('1506.99');
  });

  it('returns an empty array when the position has no transactions', async () => {
    mockApiClient.mockResolvedValue([]);
    const result = await getTransactionsByPosition('pos-empty');
    expect(result).toEqual([]);
  });
});

describe('getTransactionsPaginated query params', () => {
  const emptyPage = { data: [], pagination: {} };

  beforeEach(() => {
    vi.clearAllMocks();
    mockApiClient.mockResolvedValue(emptyPage);
  });

  const paramsOf = () =>
    (mockApiClient.mock.calls[0][1] as { params: Record<string, unknown> })
      .params;

  it('omits filter when "all" and omits sort keys when sortBy is null', async () => {
    await getTransactionsPaginated({
      page: 2,
      pageSize: 25,
      filter: 'all',
      sortBy: null,
    });
    const params = paramsOf();
    expect(params).toMatchObject({ page: 2, pageSize: 25 });
    expect(params).not.toHaveProperty('filter');
    expect(params).not.toHaveProperty('sortBy');
    expect(params).not.toHaveProperty('sortDir');
  });

  it('forwards filter, sort direction, and the date bounds when set', async () => {
    await getTransactionsPaginated({
      filter: 'buy',
      sortBy: 'date',
      sortDir: 'asc',
      dateFrom: '2026-01-01T00:00:00.000Z',
      dateTo: '2026-02-01T00:00:00.000Z',
    });
    expect(paramsOf()).toMatchObject({
      filter: 'buy',
      sortBy: 'date',
      sortDir: 'asc',
      dateFrom: '2026-01-01T00:00:00.000Z',
      dateTo: '2026-02-01T00:00:00.000Z',
    });
  });
});
