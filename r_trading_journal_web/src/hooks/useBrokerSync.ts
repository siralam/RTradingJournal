import { useCallback, useState } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  ApiError,
  approveBrokerPendingItems,
  deleteFutuConnection,
  deleteIbkrConnection,
  dismissBrokerPendingItems,
  generateFutuKeyPair,
  getBrokerConnections,
  getBrokerPendingItems,
  getBrokerSyncRuns,
  getIbkrConnection,
  restoreBrokerPendingItem,
  testFutuConnection,
  testIbkrConnection,
  triggerFutuSync,
  triggerIbkrSync,
  updateBrokerPendingItem,
  upsertFutuConnection,
  upsertIbkrConnection,
  type BrokerProvider,
  type BrokerSyncRun,
  type ListBrokerPendingItemsQuery,
  type ListBrokerSyncRunsQuery,
  type TestFutuConnectionInput,
  type TestIbkrConnectionInput,
  type TriggerBrokerSyncInput,
  type UpdateBrokerPendingItemInput,
  type UpsertFutuConnectionInput,
  type UpsertIbkrConnectionInput,
} from '../utils/api';
import { queryKeys } from './queryKeys';

const BROKER_SYNC_POLL_MS = 2500;

export function nextBrokerSyncPollIntervalMs(
  runs: readonly Pick<BrokerSyncRun, 'status'>[] | undefined,
): number | false {
  return runs?.some((r) => r.status === 'RUNNING')
    ? BROKER_SYNC_POLL_MS
    : false;
}

export function useBrokerConnections(enabled = true) {
  return useQuery({
    queryKey: queryKeys.brokerSync.connections,
    queryFn: getBrokerConnections,
    enabled,
    staleTime: 0,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status === 503) return false;
      return failureCount < 2;
    },
  });
}

export function useIbkrConnection(enabled = true) {
  return useQuery({
    queryKey: queryKeys.brokerSync.connection,
    queryFn: getIbkrConnection,
    enabled,
    staleTime: 0,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status === 503) return false;
      return failureCount < 2;
    },
  });
}

export function useBrokerLatestRun(enabled = true, provider?: BrokerProvider) {
  const query: ListBrokerSyncRunsQuery = {
    page: 1,
    pageSize: 1,
    ...(provider ? { provider } : {}),
  };
  return useQuery({
    queryKey: queryKeys.brokerSync.runs(query),
    queryFn: () => getBrokerSyncRuns(query),
    enabled,
    staleTime: 0,
    refetchInterval: (q) => nextBrokerSyncPollIntervalMs(q.state.data?.data),
  });
}

export function useBrokerSyncRuns(
  query: ListBrokerSyncRunsQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.brokerSync.runs(query),
    queryFn: () => getBrokerSyncRuns(query),
    enabled,
    staleTime: 0,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => nextBrokerSyncPollIntervalMs(q.state.data?.data),
  });
}

export function useBrokerPendingItems(
  query: ListBrokerPendingItemsQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.brokerSync.pending(query),
    queryFn: () => getBrokerPendingItems(query),
    enabled,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

// Avoid useMutation here so the plaintext Flex token never enters TanStack Query's MutationCache.
export function useUpsertIbkrConnection() {
  const queryClient = useQueryClient();
  const [isPending, setIsPending] = useState(false);

  const mutateAsync = useCallback(
    async (input: UpsertIbkrConnectionInput) => {
      setIsPending(true);
      try {
        const connection = await upsertIbkrConnection(input);
        queryClient.setQueryData(queryKeys.brokerSync.connection, connection);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.brokerSync.connections,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.brokerSync.runsAll,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.brokerSync.pendingAll,
        });
        return connection;
      } finally {
        setIsPending(false);
      }
    },
    [queryClient],
  );

  return { mutateAsync, isPending };
}

export function useTestIbkrConnection() {
  const [isPending, setIsPending] = useState(false);

  const mutateAsync = useCallback(async (input: TestIbkrConnectionInput) => {
    setIsPending(true);
    try {
      return await testIbkrConnection(input);
    } finally {
      setIsPending(false);
    }
  }, []);

  return { mutateAsync, isPending };
}

export function useDeleteIbkrConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteIbkrConnection(),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: queryKeys.brokerSync.runsAll });
      queryClient.removeQueries({ queryKey: queryKeys.brokerSync.pendingAll });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.connection,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.connections,
      });
    },
  });
}

// Avoid useMutation for Futu keypair/save/test so private keys and AppKeys never enter MutationCache.
export function useGenerateFutuKeyPair() {
  const [isPending, setIsPending] = useState(false);

  const mutateAsync = useCallback(async () => {
    setIsPending(true);
    try {
      return await generateFutuKeyPair();
    } finally {
      setIsPending(false);
    }
  }, []);

  return { mutateAsync, isPending };
}

export function useUpsertFutuConnection() {
  const queryClient = useQueryClient();
  const [isPending, setIsPending] = useState(false);

  const mutateAsync = useCallback(
    async (input: UpsertFutuConnectionInput) => {
      setIsPending(true);
      try {
        const connection = await upsertFutuConnection(input);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.brokerSync.connections,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.brokerSync.runsAll,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.brokerSync.pendingAll,
        });
        return connection;
      } finally {
        setIsPending(false);
      }
    },
    [queryClient],
  );

  return { mutateAsync, isPending };
}

export function useTestFutuConnection() {
  const [isPending, setIsPending] = useState(false);

  const mutateAsync = useCallback(async (input: TestFutuConnectionInput) => {
    setIsPending(true);
    try {
      return await testFutuConnection(input);
    } finally {
      setIsPending(false);
    }
  }, []);

  return { mutateAsync, isPending };
}

export function useDeleteFutuConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteFutuConnection(),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: queryKeys.brokerSync.runsAll });
      queryClient.removeQueries({ queryKey: queryKeys.brokerSync.pendingAll });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.connections,
      });
    },
  });
}

export function useTriggerBrokerSync(provider: BrokerProvider) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input?: TriggerBrokerSyncInput) =>
      provider === 'FUTU' ? triggerFutuSync(input) : triggerIbkrSync(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.runsAll,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.connections,
      });
      if (provider === 'IBKR') {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.brokerSync.connection,
        });
      }
    },
  });
}

export function useTriggerIbkrSync() {
  return useTriggerBrokerSync('IBKR');
}

export function useTriggerFutuSync() {
  return useTriggerBrokerSync('FUTU');
}

export function useUpdateBrokerPendingItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: UpdateBrokerPendingItemInput;
    }) => updateBrokerPendingItem(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.pendingAll,
      });
    },
  });
}

export function useApproveBrokerPendingItems() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => approveBrokerPendingItems(ids),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.pendingAll,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.positions.all,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.transactions.all,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.cashflows.all,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.fxConversions.all,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.batchPrices.all,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.portfolio.metrics,
      });
      void queryClient.invalidateQueries({
        queryKey: ['portfolio', 'navHistory'],
      });
    },
  });
}

export function useDismissBrokerPendingItems() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => dismissBrokerPendingItems(ids),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.pendingAll,
      });
    },
  });
}

export function useRestoreBrokerPendingItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => restoreBrokerPendingItem(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.pendingAll,
      });
    },
  });
}
