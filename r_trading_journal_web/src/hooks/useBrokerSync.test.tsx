import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { queryKeys } from './queryKeys';

const mockApprove = vi.fn();
const mockDelete = vi.fn();
const mockUpsert = vi.fn();
const mockTest = vi.fn();
const mockFutuKeyPair = vi.fn();
const mockFutuUpsert = vi.fn();
const mockFutuTest = vi.fn();

vi.mock('../utils/api', async () => {
  const actual =
    await vi.importActual<typeof import('../utils/api')>('../utils/api');
  return {
    ...actual,
    approveBrokerPendingItems: (...args: unknown[]) => mockApprove(...args),
    deleteIbkrConnection: (...args: unknown[]) => mockDelete(...args),
    upsertIbkrConnection: (...args: unknown[]) => mockUpsert(...args),
    testIbkrConnection: (...args: unknown[]) => mockTest(...args),
    generateFutuKeyPair: (...args: unknown[]) => mockFutuKeyPair(...args),
    upsertFutuConnection: (...args: unknown[]) => mockFutuUpsert(...args),
    testFutuConnection: (...args: unknown[]) => mockFutuTest(...args),
  };
});

import {
  nextBrokerSyncPollIntervalMs,
  useApproveBrokerPendingItems,
  useDeleteIbkrConnection,
  useGenerateFutuKeyPair,
  useTestFutuConnection,
  useTestIbkrConnection,
  useUpsertFutuConnection,
  useUpsertIbkrConnection,
} from './useBrokerSync';

function createWrapper(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('useBrokerSync', () => {
  beforeEach(() => {
    mockApprove.mockReset();
    mockDelete.mockReset();
    mockUpsert.mockReset();
    mockTest.mockReset();
    mockFutuKeyPair.mockReset();
    mockFutuUpsert.mockReset();
    mockFutuTest.mockReset();
  });

  it('polls only while a run is RUNNING', () => {
    expect(nextBrokerSyncPollIntervalMs(undefined)).toBe(false);
    expect(nextBrokerSyncPollIntervalMs([])).toBe(false);
    expect(nextBrokerSyncPollIntervalMs([{ status: 'COMPLETED' }])).toBe(false);
    expect(nextBrokerSyncPollIntervalMs([{ status: 'RUNNING' }])).toBe(2500);
  });

  it('invalidates all affected caches after approve', async () => {
    mockApprove.mockResolvedValue({
      approvedCount: 2,
      createdPositionCount: 1,
    });
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useApproveBrokerPendingItems(), {
      wrapper: createWrapper(queryClient),
    });

    await result.current.mutateAsync(['id-1', 'id-2']);
    await waitFor(() => expect(mockApprove).toHaveBeenCalledTimes(1));

    const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([
        queryKeys.brokerSync.pendingAll,
        queryKeys.positions.all,
        queryKeys.transactions.all,
        queryKeys.cashflows.all,
        queryKeys.fxConversions.all,
        queryKeys.batchPrices.all,
        queryKeys.portfolio.metrics,
        ['portfolio', 'navHistory'],
      ]),
    );
  });

  it('never stores token variables in MutationCache', async () => {
    const queryClient = new QueryClient();
    const fakeToken = 'TEST_ONLY_SECRET_TOKEN_123456';
    mockUpsert.mockResolvedValue({ connected: true, provider: 'IBKR' });
    mockTest.mockResolvedValue({ ok: true });

    const { result: upsert } = renderHook(() => useUpsertIbkrConnection(), {
      wrapper: createWrapper(queryClient),
    });
    await upsert.current.mutateAsync({
      token: fakeToken,
      flexQueryId: '123456',
    });

    const { result: test } = renderHook(() => useTestIbkrConnection(), {
      wrapper: createWrapper(queryClient),
    });
    await test.current.mutateAsync({
      token: fakeToken,
      flexQueryId: '123456',
    });

    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  });

  it('never stores Futu private key or AppKey variables in MutationCache', async () => {
    const queryClient = new QueryClient();
    mockFutuKeyPair.mockResolvedValue({
      publicKeyPem: 'PUB',
      privateKeyPem: 'PRIV',
    });
    mockFutuTest.mockResolvedValue({ ok: true, accounts: [] });
    mockFutuUpsert.mockResolvedValue({ connected: true, provider: 'FUTU' });

    const { result: keypair } = renderHook(() => useGenerateFutuKeyPair(), {
      wrapper: createWrapper(queryClient),
    });
    await keypair.current.mutateAsync();

    const { result: test } = renderHook(() => useTestFutuConnection(), {
      wrapper: createWrapper(queryClient),
    });
    await test.current.mutateAsync({
      appKey: 'TEST_ONLY_APP_KEY',
      privateKeyPem: 'TEST_ONLY_PRIVATE_KEY',
    });

    const { result: upsert } = renderHook(() => useUpsertFutuConnection(), {
      wrapper: createWrapper(queryClient),
    });
    await upsert.current.mutateAsync({
      appKey: 'TEST_ONLY_APP_KEY',
      privateKeyPem: 'TEST_ONLY_PRIVATE_KEY',
    });

    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  });

  it('removes cached runs and pending items immediately on disconnect', async () => {
    mockDelete.mockResolvedValue(undefined);
    const queryClient = new QueryClient();
    queryClient.setQueryData(queryKeys.brokerSync.runs({ page: 1 }), {
      data: [{ id: 'run-1' }],
      pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
    });
    queryClient.setQueryData(
      queryKeys.brokerSync.pending({ status: 'PENDING' }),
      {
        data: [{ id: 'item-1' }],
        pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
      },
    );

    const { result } = renderHook(() => useDeleteIbkrConnection(), {
      wrapper: createWrapper(queryClient),
    });

    await result.current.mutateAsync();
    expect(
      queryClient.getQueryData(queryKeys.brokerSync.runs({ page: 1 })),
    ).toBeUndefined();
    expect(
      queryClient.getQueryData(
        queryKeys.brokerSync.pending({ status: 'PENDING' }),
      ),
    ).toBeUndefined();
  });
});
