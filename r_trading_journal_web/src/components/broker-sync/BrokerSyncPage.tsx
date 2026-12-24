import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CalendarRange,
  Check,
  ChevronRight,
  History,
  Inbox,
  Loader2,
  Plus,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import {
  FUTU_DEFAULT_CASH_LOG_CURRENCY,
  FUTU_DEFAULT_REPORT_TIMEZONE,
  IBKR_DEFAULT_REPORT_TIMEZONE,
  apiErrorCode,
  errorReferenceCode,
  type BrokerConnection,
  type BrokerPendingItem,
  type BrokerPendingRecordKind,
  type BrokerProvider,
  type BrokerSyncRun,
} from '../../utils/api';
import {
  queryKeys,
  useApproveBrokerPendingItems,
  useBrokerConnections,
  useBrokerPendingItems,
  useBrokerSyncRuns,
  useClosedPositions,
  useDismissBrokerPendingItems,
  useOpenPositions,
  useRestoreBrokerPendingItem,
  useTags,
  useTriggerFutuSync,
  useTriggerIbkrSync,
  useUpsertFutuConnection,
  useUpsertIbkrConnection,
  useUserTimezone,
} from '../../hooks';
import { formatDateTime } from '../../utils/datetime';
import { useDialog } from '../DialogProvider';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { DataPagination } from '../DataPagination';
import { AnnouncementBanner, Card, Pill } from '../ds';
import { Button } from '../ds-primitives/button';
import { Checkbox } from '../ds-primitives/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ds-primitives/select';
import { Switch } from '../ds-primitives/switch';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../ds-primitives/tabs';
import {
  buildPositionOptions,
  formatUnsupportedBreakdown,
  isBrokerSyncNotConfiguredError,
  resolveBrokerSyncErrorCodeText,
  resolveBrokerSyncErrorMessage,
} from './brokerSyncFormat';
import { PendingItemList } from './PendingItemList';
import { PendingItemEditDialog } from './PendingItemEditDialog';
import { BulkSyncDialog } from './BulkSyncDialog';
import { BrokerBadge } from './BrokerIcons';
import { IbkrConnectionDialog } from './IbkrConnectionDialog';
import { FutuConnectionDialog } from './FutuConnectionDialog';

type PageTab = 'pending' | 'history' | 'dismissed';

const PENDING_PAGE_SIZE = 25;
const RUNS_PAGE_SIZE = 20;
const ALL_FILTER = '__ALL__';
const SUPPORTED_PROVIDERS: readonly BrokerProvider[] = ['IBKR', 'FUTU'];

function statusPillVariant(
  status: BrokerSyncRun['status'],
): 'info' | 'success' | 'destructive' {
  if (status === 'RUNNING') return 'info';
  if (status === 'COMPLETED') return 'success';
  return 'destructive';
}

function brokerNameKey(provider: BrokerProvider): string {
  return provider === 'FUTU'
    ? 'brokerSync.brokers.futu.name'
    : 'brokerSync.brokers.ibkr.name';
}

function brokerMethodKey(provider: BrokerProvider): string {
  return provider === 'FUTU'
    ? 'brokerSync.brokers.futu.method'
    : 'brokerSync.brokers.ibkr.method';
}

function brokerSupportedKey(provider: BrokerProvider): string {
  return provider === 'FUTU'
    ? 'brokerSync.brokers.futu.supported'
    : 'brokerSync.brokers.ibkr.supported';
}

function BrokerPickerTile({
  provider,
  disabled,
  compact,
  onClick,
}: {
  provider: BrokerProvider;
  disabled: boolean;
  compact: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="ds-card group flex flex-col justify-between gap-4 p-4 text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrokerBadge provider={provider} size={compact ? 'md' : 'lg'} />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-fg truncate">
                {t(brokerNameKey(provider))}
              </div>
              <div className="text-xs text-fg-muted truncate">
                {t(brokerMethodKey(provider))}
              </div>
            </div>
          </div>
          <Pill variant="neutral" className="shrink-0">
            {t('brokerSync.brokers.readOnly')}
          </Pill>
        </div>
        {!compact && (
          <p className="text-xs text-fg-muted leading-relaxed">
            {t(brokerSupportedKey(provider))}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between pt-3 border-t border-border/60 text-xs font-medium text-primary">
        <span>{t('brokerSync.brokers.connectAction')}</span>
        <ChevronRight
          className="w-4 h-4 transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </div>
    </button>
  );
}

function ConnectedBrokerCard({
  connection,
  userTimezone,
  notConfigured,
  isTriggering,
  isRunning,
  autoApproveEnabled,
  isUpdatingAutoApprove,
  onSyncNow,
  onOpenBulkSync,
  onOpenSettings,
  onToggleAutoApprove,
}: {
  connection: BrokerConnection;
  userTimezone: string;
  notConfigured: boolean;
  isTriggering: boolean;
  isRunning: boolean;
  autoApproveEnabled: boolean;
  isUpdatingAutoApprove: boolean;
  onSyncNow: () => void;
  onOpenBulkSync: () => void;
  onOpenSettings: () => void;
  onToggleAutoApprove: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const provider = connection.provider;
  const busy = isTriggering || isRunning;
  const futuConfig = provider === 'FUTU' ? connection.providerConfig : null;
  const futuAccountCount = futuConfig
    ? futuConfig.selectedAccountIds.length > 0
      ? futuConfig.selectedAccountIds.length
      : futuConfig.authorizedAccounts.length
    : 0;

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <BrokerBadge provider={provider} size="md" />
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-fg">
                {t(brokerNameKey(provider))}
              </span>
              {connection.lastSyncStatus === 'TOKEN_EXPIRED' ? (
                <Pill variant="destructive">
                  {t(
                    provider === 'FUTU'
                      ? 'brokerSync.status.credentialsExpired'
                      : 'brokerSync.status.tokenExpired',
                  )}
                </Pill>
              ) : connection.lastSyncStatus === 'ERROR' ? (
                <Pill variant="warning">{t('brokerSync.status.error')}</Pill>
              ) : (
                <Pill variant="success">{t('brokerSync.status.ok')}</Pill>
              )}
              {connection.tokenLast4 && (
                <span className="text-xs font-mono text-fg-muted">
                  {t(
                    provider === 'FUTU'
                      ? 'brokerSync.status.appKeyMasked'
                      : 'brokerSync.status.tokenMasked',
                    { last4: connection.tokenLast4 },
                  )}
                </span>
              )}
            </div>
            <div className="text-xs text-fg-muted">
              {t(brokerMethodKey(provider))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            disabled={notConfigured || busy}
            onClick={onSyncNow}
          >
            {busy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            {busy
              ? t('brokerSync.actions.syncing')
              : t('brokerSync.actions.syncNow')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={notConfigured || isRunning}
            onClick={onOpenBulkSync}
          >
            <CalendarRange className="w-4 h-4" />
            {t('brokerSync.actions.importRange')}
          </Button>
          <Button
            type="button"
            size="icon"
            disabled={notConfigured}
            onClick={onOpenSettings}
            aria-label={`${t('brokerSync.actions.settings')} — ${t(brokerNameKey(provider))}`}
            title={t('brokerSync.actions.settings')}
          >
            <Settings className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className="border-t border-border/70 pt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-fg-muted">
        {provider === 'IBKR' ? (
          <span>
            {t('brokerSync.status.queryId')}:{' '}
            <strong className="font-mono text-fg">
              {connection.flexQueryId ?? '—'}
            </strong>
          </span>
        ) : (
          <>
            <span>
              {t('brokerSync.status.accountsCount')}:{' '}
              <strong className="text-fg tabular-nums">
                {futuAccountCount > 0 ? futuAccountCount : '—'}
              </strong>
            </span>
            <span>
              {t('brokerSync.status.defaultCurrency')}:{' '}
              <strong className="text-fg">
                {futuConfig?.defaultCashLogCurrency ??
                  FUTU_DEFAULT_CASH_LOG_CURRENCY}
              </strong>
            </span>
          </>
        )}
        <span>
          {t('brokerSync.status.timezone')}:{' '}
          <strong className="text-fg">{connection.reportTimezone}</strong>
        </span>
        <span>
          {t('brokerSync.status.autoSync')}:{' '}
          <strong className="text-fg">
            {t(
              connection.autoSyncEnabled
                ? 'brokerSync.status.autoSyncOn'
                : 'brokerSync.status.autoSyncOff',
            )}
          </strong>
        </span>
        <span>
          {t('brokerSync.status.lastSynced')}:{' '}
          <strong className="text-fg">
            {connection.lastSyncedAt
              ? formatDateTime(connection.lastSyncedAt, userTimezone)
              : t('brokerSync.status.neverSynced')}
          </strong>
        </span>
        {connection.lastSyncCursorDate && (
          <span>
            {t('brokerSync.status.cursorDate')}:{' '}
            <strong className="text-fg tabular-nums">
              {connection.lastSyncCursorDate}
            </strong>
          </span>
        )}
      </div>

      <div className="border-t border-border/70 pt-3 flex items-start justify-between gap-4">
        <div className="space-y-0.5 min-w-0">
          <label
            htmlFor={`broker-auto-approve-${provider}`}
            className="text-xs font-medium text-fg cursor-pointer"
          >
            {t('brokerSync.status.autoApproveLabel')}
          </label>
          <p className="text-xs text-fg-muted">
            {t('brokerSync.status.autoApproveDesc')}
          </p>
        </div>
        <Switch
          id={`broker-auto-approve-${provider}`}
          checked={autoApproveEnabled}
          onCheckedChange={onToggleAutoApprove}
          disabled={notConfigured || isUpdatingAutoApprove}
        />
      </div>
    </Card>
  );
}

export function BrokerSyncPage() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const queryClient = useQueryClient();
  const userTimezone = useUserTimezone() ?? 'UTC';

  const [activeTab, setActiveTab] = useState<PageTab>('pending');
  const [kindFilter, setKindFilter] = useState<string>(ALL_FILTER);
  const [pendingProviderFilter, setPendingProviderFilter] =
    useState<string>(ALL_FILTER);
  const [runsProviderFilter, setRunsProviderFilter] =
    useState<string>(ALL_FILTER);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [pendingPage, setPendingPage] = useState(1);
  const [dismissedPage, setDismissedPage] = useState(1);
  const [runsPage, setRunsPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [ibkrDialogOpen, setIbkrDialogOpen] = useState(false);
  const [futuDialogOpen, setFutuDialogOpen] = useState(false);
  const [bulkSyncOpen, setBulkSyncOpen] = useState(false);
  const [bulkSyncProvider, setBulkSyncProvider] =
    useState<BrokerProvider>('IBKR');
  const [bulkSyncMode, setBulkSyncMode] = useState<'firstSync' | 'bulkRange'>(
    'bulkRange',
  );
  const [editingItem, setEditingItem] = useState<BrokerPendingItem | null>(
    null,
  );
  const [togglingAutoApproveProvider, setTogglingAutoApproveProvider] =
    useState<BrokerProvider | null>(null);
  const [optimisticAutoApprove, setOptimisticAutoApprove] = useState<
    Partial<Record<BrokerProvider, boolean>>
  >({});

  const connectionsQuery = useBrokerConnections(true);
  const notConfigured = isBrokerSyncNotConfiguredError(connectionsQuery.error);
  const connections = useMemo(
    () => connectionsQuery.data ?? [],
    [connectionsQuery.data],
  );

  const connectionByProvider = useMemo(() => {
    const map = new Map<BrokerProvider, BrokerConnection>();
    for (const conn of connections) {
      map.set(conn.provider, conn);
    }
    return map;
  }, [connections]);

  const ibkrConnection = connectionByProvider.get('IBKR') ?? null;
  const futuConnection = connectionByProvider.get('FUTU') ?? null;

  const connectedBrokers = useMemo(
    () =>
      SUPPORTED_PROVIDERS.map((p) => connectionByProvider.get(p)).filter(
        (c): c is BrokerConnection => c?.connected === true,
      ),
    [connectionByProvider],
  );
  const unconnectedProviders = useMemo(
    () =>
      SUPPORTED_PROVIDERS.filter(
        (p) => connectionByProvider.get(p)?.connected !== true,
      ),
    [connectionByProvider],
  );
  const hasAnyConnected = connectedBrokers.length > 0;

  const recentRunsQuery = useBrokerSyncRuns(
    { page: 1, pageSize: 10 },
    hasAnyConnected,
  );
  const recentRuns = useMemo(
    () => recentRunsQuery.data?.data ?? [],
    [recentRunsQuery.data?.data],
  );

  const runsQuery = useBrokerSyncRuns(
    {
      ...(runsProviderFilter !== ALL_FILTER
        ? { provider: runsProviderFilter as BrokerProvider }
        : {}),
      page: runsPage,
      pageSize: RUNS_PAGE_SIZE,
    },
    hasAnyConnected,
  );
  const runs = useMemo(
    () => runsQuery.data?.data ?? [],
    [runsQuery.data?.data],
  );

  const runningByProvider = useMemo(() => {
    const combined = [...recentRuns, ...runs];
    const map: Record<BrokerProvider, BrokerSyncRun | null> = {
      IBKR: null,
      FUTU: null,
    };
    for (const run of combined) {
      if (run.status === 'RUNNING' && !map[run.provider]) {
        map[run.provider] = run;
      }
    }
    return map;
  }, [recentRuns, runs]);

  const runningRuns = SUPPORTED_PROVIDERS.map(
    (p) => runningByProvider[p],
  ).filter((r): r is BrokerSyncRun => r !== null);
  const anyRunning = runningRuns.length > 0;

  const wasRunningRef = useRef(false);
  useEffect(() => {
    if (wasRunningRef.current && !anyRunning) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.pendingAll,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.runsAll,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.connections,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.brokerSync.connection,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.notifications.all,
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
    }
    wasRunningRef.current = anyRunning;
  }, [anyRunning, queryClient]);

  const hasActiveFilter =
    kindFilter !== ALL_FILTER ||
    pendingProviderFilter !== ALL_FILTER ||
    errorsOnly;
  const pendingParams = {
    status: 'PENDING' as const,
    ...(pendingProviderFilter !== ALL_FILTER
      ? { provider: pendingProviderFilter as BrokerProvider }
      : {}),
    ...(kindFilter !== ALL_FILTER
      ? { recordKind: kindFilter as BrokerPendingRecordKind }
      : {}),
    ...(errorsOnly ? { hasErrors: true } : {}),
    page: pendingPage,
    pageSize: PENDING_PAGE_SIZE,
  };
  const pendingQuery = useBrokerPendingItems(pendingParams, hasAnyConnected);
  const pendingBadgeQuery = useBrokerPendingItems(
    { status: 'PENDING', page: 1, pageSize: 1 },
    hasAnyConnected && hasActiveFilter,
  );
  const dismissedQuery = useBrokerPendingItems(
    {
      status: 'DISMISSED',
      page: dismissedPage,
      pageSize: PENDING_PAGE_SIZE,
    },
    hasAnyConnected && activeTab === 'dismissed',
  );

  const tagsQuery = useTags(hasAnyConnected);
  const openPositionsQuery = useOpenPositions(hasAnyConnected);
  const closedPositionsQuery = useClosedPositions(
    { page: 1, pageSize: 200 },
    hasAnyConnected,
  );

  const triggerIbkrSyncMutation = useTriggerIbkrSync();
  const triggerFutuSyncMutation = useTriggerFutuSync();
  const upsertIbkrConnectionMutation = useUpsertIbkrConnection();
  const upsertFutuConnectionMutation = useUpsertFutuConnection();
  const approveMutation = useApproveBrokerPendingItems();
  const dismissMutation = useDismissBrokerPendingItems();
  const restoreMutation = useRestoreBrokerPendingItem();

  const tags = tagsQuery.data ?? [];
  const positionOptions = useMemo(
    () =>
      buildPositionOptions(
        openPositionsQuery.data ?? [],
        closedPositionsQuery.data?.data ?? [],
      ),
    [openPositionsQuery.data, closedPositionsQuery.data?.data],
  );
  const positionsById = useMemo(
    () => new Map(positionOptions.map((p) => [p.id, p])),
    [positionOptions],
  );

  const pendingItems = pendingQuery.data?.data ?? [];
  const dismissedItems = dismissedQuery.data?.data ?? [];

  const openConnectionDialog = (provider: BrokerProvider) => {
    if (provider === 'FUTU') setFutuDialogOpen(true);
    else setIbkrDialogOpen(true);
  };

  const openBulkSyncDialog = (
    provider: BrokerProvider,
    mode: 'firstSync' | 'bulkRange' = 'bulkRange',
  ) => {
    setBulkSyncProvider(provider);
    setBulkSyncMode(mode);
    setBulkSyncOpen(true);
  };

  const handleTabChange = (next: string) => {
    setActiveTab(next as PageTab);
    setSelectedIds(new Set());
  };

  const handleKindFilterChange = (next: string) => {
    setKindFilter(next);
    setPendingPage(1);
    setSelectedIds(new Set());
  };

  const handlePendingProviderFilterChange = (next: string) => {
    setPendingProviderFilter(next);
    setPendingPage(1);
    setSelectedIds(new Set());
  };

  const handleRunsProviderFilterChange = (next: string) => {
    setRunsProviderFilter(next);
    setRunsPage(1);
  };

  const handleErrorsOnlyChange = (checked: boolean) => {
    setErrorsOnly(checked);
    setPendingPage(1);
    setSelectedIds(new Set());
  };

  const handlePendingPageChange = (nextPage: number) => {
    setPendingPage(nextPage);
    setSelectedIds(new Set());
  };

  const selectedItems = pendingItems.filter((item) => selectedIds.has(item.id));
  const invalidSelectedCount = selectedItems.filter(
    (item) => item.validationErrors.length > 0,
  ).length;
  const anyActionBusy =
    approveMutation.isPending ||
    dismissMutation.isPending ||
    restoreMutation.isPending;

  const toggleSelect = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleSelectAll = (checked: boolean) => {
    if (!checked) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(pendingItems.map((item) => item.id)));
  };

  const stepBackIfPageCleared = (
    removedCount: number,
    pageItemsCount: number,
    currentPage: number,
    setPage: (p: number) => void,
  ) => {
    if (currentPage > 1 && removedCount >= pageItemsCount) {
      setPage(currentPage - 1);
    }
  };

  const handleSyncNow = async (conn: BrokerConnection) => {
    if (!conn.lastSyncCursorDate) {
      openBulkSyncDialog(conn.provider, 'firstSync');
      return;
    }
    try {
      if (conn.provider === 'FUTU') {
        await triggerFutuSyncMutation.mutateAsync({});
      } else {
        await triggerIbkrSyncMutation.mutateAsync({});
      }
      setRunsPage(1);
    } catch (err) {
      if (apiErrorCode(err) === 'INITIAL_SYNC_RANGE_REQUIRED') {
        openBulkSyncDialog(conn.provider, 'firstSync');
        return;
      }
      dialog.error(resolveBrokerSyncErrorMessage(err, t, conn.provider));
    }
  };

  const handleToggleAutoApprove = async (
    conn: BrokerConnection,
    enabled: boolean,
  ) => {
    const previousConnections = queryClient.getQueryData<BrokerConnection[]>(
      queryKeys.brokerSync.connections,
    );
    setOptimisticAutoApprove((prev) => ({ ...prev, [conn.provider]: enabled }));
    setTogglingAutoApproveProvider(conn.provider);
    queryClient.setQueryData<BrokerConnection[]>(
      queryKeys.brokerSync.connections,
      (prev) =>
        prev?.map((c) =>
          c.provider === conn.provider
            ? { ...c, autoApproveEnabled: enabled }
            : c,
        ),
    );
    try {
      const updated =
        conn.provider === 'FUTU'
          ? await upsertFutuConnectionMutation.mutateAsync({
              reportTimezone: conn.reportTimezone,
              autoSyncEnabled: conn.autoSyncEnabled,
              autoApproveEnabled: enabled,
            })
          : await upsertIbkrConnectionMutation.mutateAsync({
              flexQueryId: conn.flexQueryId ?? '',
              reportTimezone: conn.reportTimezone,
              autoSyncEnabled: conn.autoSyncEnabled,
              autoApproveEnabled: enabled,
            });
      queryClient.setQueryData<BrokerConnection[]>(
        queryKeys.brokerSync.connections,
        (prev) =>
          prev?.map((c) => (c.provider === conn.provider ? updated : c)),
      );
    } catch (err) {
      if (previousConnections !== undefined) {
        queryClient.setQueryData<BrokerConnection[]>(
          queryKeys.brokerSync.connections,
          previousConnections,
        );
      }
      dialog.error(resolveBrokerSyncErrorMessage(err, t, conn.provider));
    } finally {
      setOptimisticAutoApprove((prev) => {
        const next = { ...prev };
        delete next[conn.provider];
        return next;
      });
      setTogglingAutoApproveProvider(null);
    }
  };

  const handleApproveIds = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      const res = await approveMutation.mutateAsync(ids);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      stepBackIfPageCleared(
        ids.length,
        pendingItems.length,
        pendingPage,
        setPendingPage,
      );
      dialog.success(
        res.createdPositionCount > 0
          ? t('brokerSync.bulk.approveSuccessWithPositions', {
              count: res.approvedCount,
              positions: res.createdPositionCount,
            })
          : t('brokerSync.bulk.approveSuccess', { count: res.approvedCount }),
      );
    } catch (err) {
      dialog.error(resolveBrokerSyncErrorMessage(err, t));
    }
  };

  const handleDismissIds = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      const res = await dismissMutation.mutateAsync(ids);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      stepBackIfPageCleared(
        ids.length,
        pendingItems.length,
        pendingPage,
        setPendingPage,
      );
      dialog.success(
        t('brokerSync.bulk.dismissSuccess', { count: res.dismissedCount }),
      );
    } catch (err) {
      dialog.error(resolveBrokerSyncErrorMessage(err, t));
    }
  };

  const handleRestore = async (item: BrokerPendingItem) => {
    try {
      await restoreMutation.mutateAsync(item.id);
      stepBackIfPageCleared(
        1,
        dismissedItems.length,
        dismissedPage,
        setDismissedPage,
      );
      dialog.success(t('brokerSync.bulk.restoreSuccess'));
    } catch (err) {
      dialog.error(resolveBrokerSyncErrorMessage(err, t));
    }
  };

  const pendingTotal = hasActiveFilter
    ? pendingBadgeQuery.data?.pagination.totalItems
    : pendingQuery.data?.pagination.totalItems;
  const bulkBarVisible = activeTab === 'pending' && selectedItems.length > 0;

  const editingReportTimezone = editingItem
    ? (connectionByProvider.get(editingItem.provider)?.reportTimezone ??
      (editingItem.provider === 'FUTU'
        ? FUTU_DEFAULT_REPORT_TIMEZONE
        : IBKR_DEFAULT_REPORT_TIMEZONE))
    : IBKR_DEFAULT_REPORT_TIMEZONE;

  return (
    <div
      className={
        bulkBarVisible ? 'space-y-5 pb-36 md:pb-24' : 'space-y-5 pb-10 md:pb-6'
      }
    >
      <div className="md:sr-only">
        <h1 className="m-0 text-[19px] font-bold leading-tight tracking-tight text-fg">
          {t('brokerSync.title')}
        </h1>
        <p className="mt-1 text-[13px] text-fg-muted">
          {t('brokerSync.subtitle')}
        </p>
      </div>

      {notConfigured && (
        <AnnouncementBanner
          tone="warning"
          toneLabel={t('a11y.bannerTone.warning')}
        >
          {t('brokerSync.status.notConfiguredBanner')}
        </AnnouncementBanner>
      )}

      {connectedBrokers.map((conn) =>
        conn.lastSyncStatus === 'TOKEN_EXPIRED' ? (
          <AnnouncementBanner
            key={`expired-${conn.provider}`}
            tone="danger"
            toneLabel={t('a11y.bannerTone.danger')}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {t(
                  conn.provider === 'FUTU'
                    ? 'brokerSync.status.credentialsExpiredBanner'
                    : 'brokerSync.status.tokenExpiredBanner',
                  { broker: t(brokerNameKey(conn.provider)) },
                )}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => openConnectionDialog(conn.provider)}
              >
                {t(
                  conn.provider === 'FUTU'
                    ? 'brokerSync.actions.updateCredentials'
                    : 'brokerSync.actions.updateToken',
                )}
              </Button>
            </div>
          </AnnouncementBanner>
        ) : conn.lastSyncStatus === 'ERROR' && conn.lastSyncErrorCode ? (
          <AnnouncementBanner
            key={`error-${conn.provider}`}
            tone="warning"
            toneLabel={t('a11y.bannerTone.warning')}
          >
            {t('brokerSync.status.errorBanner', {
              broker: t(brokerNameKey(conn.provider)),
              reason: resolveBrokerSyncErrorCodeText(
                conn.lastSyncErrorCode,
                t,
                conn.provider,
              ),
            })}
          </AnnouncementBanner>
        ) : null,
      )}

      {runningRuns.map((run) => (
        <AnnouncementBanner
          key={`running-${run.id}`}
          tone="info"
          toneLabel={t('a11y.bannerTone.info')}
        >
          {t('brokerSync.status.runningBanner', {
            broker: t(brokerNameKey(run.provider)),
            from: run.fromDate,
            to: run.toDate,
          })}
        </AnnouncementBanner>
      ))}

      {connectionsQuery.isLoading && (
        <Card className="p-6 flex items-center justify-center gap-2 text-sm text-fg-muted">
          <Loader2 className="w-4 h-4 animate-spin" />
          {t('common.loading')}
        </Card>
      )}

      {connectionsQuery.isError && !notConfigured && (
        <ErrorState
          code={errorReferenceCode(connectionsQuery.error)}
          onRetry={() => void connectionsQuery.refetch()}
        />
      )}

      {!connectionsQuery.isLoading &&
        !connectionsQuery.isError &&
        !hasAnyConnected && (
          <section
            aria-labelledby="broker-sync-connect-heading"
            className="space-y-3"
          >
            <div>
              <h2
                id="broker-sync-connect-heading"
                className="text-sm font-semibold text-fg"
              >
                {t('brokerSync.brokers.connectTitle')}
              </h2>
              <p className="mt-1 text-xs text-fg-muted">
                {t('brokerSync.brokers.connectDesc')}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {SUPPORTED_PROVIDERS.map((provider) => (
                <BrokerPickerTile
                  key={provider}
                  provider={provider}
                  disabled={notConfigured}
                  compact={false}
                  onClick={() => openConnectionDialog(provider)}
                />
              ))}

              <div className="rounded-xl border border-dashed border-border bg-surface-sunken/30 px-3 py-2 sm:p-4 flex sm:flex-col sm:justify-between gap-2.5 sm:gap-4">
                <div className="flex items-center gap-2.5 sm:block sm:space-y-3 min-w-0">
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                    <span className="w-6 h-6 rounded-md sm:w-12 sm:h-12 sm:rounded-xl bg-surface-sunken border border-border/60 inline-flex items-center justify-center shrink-0 text-fg-muted">
                      <Plus className="w-3.5 h-3.5 sm:w-5 sm:h-5" aria-hidden />
                    </span>
                    <div className="flex flex-wrap items-baseline gap-x-2 sm:block min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-fg">
                        {t('brokerSync.brokers.moreTitle')}
                      </div>
                      <div className="text-[11px] sm:text-xs text-fg-muted">
                        {t('brokerSync.brokers.comingSoon')}
                      </div>
                    </div>
                  </div>
                  <p className="hidden sm:block text-xs text-fg-muted leading-relaxed">
                    {t('brokerSync.brokers.moreDesc')}
                  </p>
                </div>
              </div>
            </div>
          </section>
        )}

      {hasAnyConnected && (
        <>
          <section
            aria-label={t('brokerSync.brokers.connectedTitle')}
            className="space-y-3"
          >
            {connectedBrokers.map((conn) => (
              <ConnectedBrokerCard
                key={conn.provider}
                connection={conn}
                userTimezone={userTimezone}
                notConfigured={notConfigured}
                isTriggering={
                  conn.provider === 'FUTU'
                    ? triggerFutuSyncMutation.isPending
                    : triggerIbkrSyncMutation.isPending
                }
                isRunning={runningByProvider[conn.provider] !== null}
                autoApproveEnabled={
                  optimisticAutoApprove[conn.provider] ??
                  conn.autoApproveEnabled
                }
                isUpdatingAutoApprove={
                  togglingAutoApproveProvider === conn.provider
                }
                onSyncNow={() => void handleSyncNow(conn)}
                onOpenBulkSync={() =>
                  openBulkSyncDialog(conn.provider, 'bulkRange')
                }
                onOpenSettings={() => openConnectionDialog(conn.provider)}
                onToggleAutoApprove={(enabled) =>
                  void handleToggleAutoApprove(conn, enabled)
                }
              />
            ))}
          </section>

          {unconnectedProviders.length > 0 && (
            <section
              aria-labelledby="broker-sync-add-another-heading"
              className="space-y-2.5"
            >
              <h2
                id="broker-sync-add-another-heading"
                className="text-xs font-semibold uppercase tracking-wide text-fg-muted"
              >
                {t('brokerSync.brokers.addAnotherTitle')}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {unconnectedProviders.map((provider) => (
                  <BrokerPickerTile
                    key={provider}
                    provider={provider}
                    disabled={notConfigured}
                    compact
                    onClick={() => openConnectionDialog(provider)}
                  />
                ))}
                <div className="rounded-xl border border-dashed border-border bg-surface-sunken/30 px-3 py-2 sm:p-4 flex items-center gap-2.5 sm:gap-3">
                  <span className="w-6 h-6 rounded-md sm:w-10 sm:h-10 sm:rounded-xl bg-surface-sunken border border-border/60 inline-flex items-center justify-center shrink-0 text-fg-muted">
                    <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden />
                  </span>
                  <div className="flex flex-wrap items-baseline gap-x-2 sm:block min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-fg">
                      {t('brokerSync.brokers.moreTitle')}
                    </div>
                    <div className="text-[11px] sm:text-xs text-fg-muted">
                      {t('brokerSync.brokers.comingSoon')}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          <Tabs
            value={activeTab}
            onValueChange={handleTabChange}
            className="space-y-4"
          >
            <div className="overflow-x-auto pb-1">
              <TabsList>
                <TabsTrigger value="pending">
                  <Inbox className="w-4 h-4" />
                  <span>{t('brokerSync.tabs.pending')}</span>
                  {pendingTotal !== undefined && pendingTotal > 0 && (
                    <span className="ml-1 rounded-full bg-primary-soft px-1.5 py-0.5 text-[11px] font-semibold text-primary tabular-nums">
                      {pendingTotal}
                    </span>
                  )}
                </TabsTrigger>
                <TabsTrigger value="history">
                  <History className="w-4 h-4" />
                  <span>{t('brokerSync.tabs.history')}</span>
                </TabsTrigger>
                <TabsTrigger value="dismissed">
                  <X className="w-4 h-4" />
                  <span>{t('brokerSync.tabs.dismissed')}</span>
                </TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value="pending" className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-44">
                  <Select
                    value={pendingProviderFilter}
                    onValueChange={handlePendingProviderFilterChange}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={t('brokerSync.filters.providerLabel')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_FILTER}>
                        {t('brokerSync.filters.allProviders')}
                      </SelectItem>
                      <SelectItem value="IBKR">
                        {t('brokerSync.brokers.ibkr.name')}
                      </SelectItem>
                      <SelectItem value="FUTU">
                        {t('brokerSync.brokers.futu.name')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="w-44">
                  <Select
                    value={kindFilter}
                    onValueChange={handleKindFilterChange}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={t('brokerSync.filters.kindLabel')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_FILTER}>
                        {t('brokerSync.filters.allKinds')}
                      </SelectItem>
                      <SelectItem value="TRADE">
                        {t('brokerSync.kinds.TRADE')}
                      </SelectItem>
                      <SelectItem value="DIVIDEND">
                        {t('brokerSync.kinds.DIVIDEND')}
                      </SelectItem>
                      <SelectItem value="CASHFLOW">
                        {t('brokerSync.kinds.CASHFLOW')}
                      </SelectItem>
                      <SelectItem value="FX_CONVERSION">
                        {t('brokerSync.kinds.FX_CONVERSION')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <label className="inline-flex items-center gap-2 text-sm text-fg-subtle cursor-pointer select-none">
                  <Checkbox
                    checked={errorsOnly}
                    onCheckedChange={(checked) =>
                      handleErrorsOnlyChange(checked === true)
                    }
                  />
                  <span>{t('brokerSync.filters.errorsOnly')}</span>
                </label>
              </div>

              {pendingQuery.isLoading ? (
                <Card className="p-8 flex items-center justify-center gap-2 text-sm text-fg-muted">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('common.loading')}
                </Card>
              ) : pendingQuery.isError ? (
                <ErrorState
                  code={errorReferenceCode(pendingQuery.error)}
                  onRetry={() => void pendingQuery.refetch()}
                />
              ) : pendingItems.length === 0 ? (
                <>
                  <Card>
                    <EmptyState
                      icon={Inbox}
                      title={t('brokerSync.empty.pendingTitle')}
                      description={t('brokerSync.empty.pendingDesc')}
                    />
                  </Card>
                  {pendingQuery.data &&
                    pendingQuery.data.pagination.totalItems > 0 && (
                      <DataPagination
                        currentPage={pendingQuery.data.pagination.page}
                        totalPages={pendingQuery.data.pagination.totalPages}
                        totalItems={pendingQuery.data.pagination.totalItems}
                        pageSize={pendingQuery.data.pagination.pageSize}
                        onPageChange={handlePendingPageChange}
                        isLoading={pendingQuery.isFetching}
                      />
                    )}
                </>
              ) : (
                <>
                  <PendingItemList
                    items={pendingItems}
                    mode="pending"
                    userTimezone={userTimezone}
                    tags={tags}
                    positionsById={positionsById}
                    selectedIds={selectedIds}
                    busy={anyActionBusy}
                    onToggleSelect={toggleSelect}
                    onToggleSelectAll={toggleSelectAll}
                    onEdit={setEditingItem}
                    onApprove={(item) => void handleApproveIds([item.id])}
                    onDismiss={(item) => void handleDismissIds([item.id])}
                    onRestore={(item) => void handleRestore(item)}
                  />
                  {pendingQuery.data && (
                    <DataPagination
                      currentPage={pendingQuery.data.pagination.page}
                      totalPages={pendingQuery.data.pagination.totalPages}
                      totalItems={pendingQuery.data.pagination.totalItems}
                      pageSize={pendingQuery.data.pagination.pageSize}
                      onPageChange={handlePendingPageChange}
                      isLoading={pendingQuery.isFetching}
                    />
                  )}
                </>
              )}
            </TabsContent>

            <TabsContent value="history" className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-44">
                  <Select
                    value={runsProviderFilter}
                    onValueChange={handleRunsProviderFilterChange}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={t('brokerSync.filters.providerLabel')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_FILTER}>
                        {t('brokerSync.filters.allProviders')}
                      </SelectItem>
                      <SelectItem value="IBKR">
                        {t('brokerSync.brokers.ibkr.name')}
                      </SelectItem>
                      <SelectItem value="FUTU">
                        {t('brokerSync.brokers.futu.name')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {runsQuery.isLoading ? (
                <Card className="p-8 flex items-center justify-center gap-2 text-sm text-fg-muted">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('common.loading')}
                </Card>
              ) : runsQuery.isError ? (
                <ErrorState
                  code={errorReferenceCode(runsQuery.error)}
                  onRetry={() => void runsQuery.refetch()}
                />
              ) : runs.length === 0 ? (
                <Card>
                  <EmptyState
                    icon={History}
                    title={t('brokerSync.empty.runsTitle')}
                    description={t('brokerSync.empty.runsDesc')}
                  />
                </Card>
              ) : (
                <>
                  <div className="hidden md:block">
                    <Card flush className="overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="ds-table w-full">
                          <thead>
                            <tr>
                              <th>{t('brokerSync.columns.broker')}</th>
                              <th>{t('brokerSync.runs.started')}</th>
                              <th>{t('brokerSync.runs.trigger')}</th>
                              <th>{t('brokerSync.runs.range')}</th>
                              <th>{t('brokerSync.runs.status')}</th>
                              <th className="text-right">
                                {t('brokerSync.runs.autoApproved')}
                              </th>
                              <th className="text-right">
                                {t('brokerSync.runs.staged')}
                              </th>
                              <th className="text-right">
                                {t('brokerSync.runs.duplicates')}
                              </th>
                              <th className="text-right">
                                {t('brokerSync.runs.unsupported')}
                              </th>
                              <th>{t('brokerSync.runs.error')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {runs.map((run) => {
                              const breakdownText = formatUnsupportedBreakdown(
                                run.unsupportedBreakdown,
                              );
                              const runBrokerName = t(
                                brokerNameKey(run.provider),
                              );
                              return (
                                <tr key={run.id}>
                                  <td>
                                    <span
                                      title={runBrokerName}
                                      aria-label={runBrokerName}
                                      className="inline-flex"
                                    >
                                      <BrokerBadge
                                        provider={run.provider}
                                        size="sm"
                                      />
                                    </span>
                                  </td>
                                  <td className="whitespace-nowrap text-xs text-fg-muted tabular-nums">
                                    {formatDateTime(
                                      run.createdAt,
                                      userTimezone,
                                    )}
                                  </td>
                                  <td className="text-sm text-fg">
                                    {t(
                                      `brokerSync.runs.triggers.${run.trigger}`,
                                    )}
                                  </td>
                                  <td className="text-xs text-fg-muted whitespace-nowrap tabular-nums">
                                    {run.fromDate} → {run.toDate}
                                  </td>
                                  <td>
                                    <Pill
                                      variant={statusPillVariant(run.status)}
                                    >
                                      {t(
                                        `brokerSync.runs.statuses.${run.status}`,
                                      )}
                                    </Pill>
                                  </td>
                                  <td className="text-right text-sm tabular-nums text-fg">
                                    {run.autoApprovedCount ?? '—'}
                                  </td>
                                  <td className="text-right text-sm tabular-nums text-fg">
                                    {run.stagedCount ?? '—'}
                                  </td>
                                  <td className="text-right text-sm tabular-nums text-fg-muted">
                                    {run.duplicateCount ?? '—'}
                                  </td>
                                  <td
                                    className="text-right text-sm tabular-nums text-fg-muted"
                                    title={
                                      breakdownText
                                        ? t(
                                            'brokerSync.runs.unsupportedTooltip',
                                            { breakdown: breakdownText },
                                          )
                                        : undefined
                                    }
                                  >
                                    {run.unsupportedCount ?? '—'}
                                    {breakdownText && (
                                      <span className="block text-[11px] text-fg-muted">
                                        {breakdownText}
                                      </span>
                                    )}
                                  </td>
                                  <td className="text-xs text-destructive max-w-[280px]">
                                    {run.errorCode ? (
                                      <>
                                        {resolveBrokerSyncErrorCodeText(
                                          run.errorCode,
                                          t,
                                          run.provider,
                                        )}
                                        {run.errorDetail && (
                                          <span className="mt-0.5 block text-[11px] text-fg-muted break-words">
                                            {run.errorDetail}
                                          </span>
                                        )}
                                      </>
                                    ) : (
                                      '—'
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  </div>

                  <div className="space-y-3 md:hidden">
                    {runs.map((run) => {
                      const breakdownText = formatUnsupportedBreakdown(
                        run.unsupportedBreakdown,
                      );
                      return (
                        <Card key={run.id} className="space-y-2 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <BrokerBadge provider={run.provider} size="sm" />
                              <span className="text-sm font-semibold text-fg truncate">
                                {t(`brokerSync.runs.triggers.${run.trigger}`)}
                              </span>
                            </div>
                            <Pill variant={statusPillVariant(run.status)}>
                              {t(`brokerSync.runs.statuses.${run.status}`)}
                            </Pill>
                          </div>
                          <div className="text-xs text-fg-muted tabular-nums">
                            {run.fromDate} → {run.toDate}
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-subtle tabular-nums">
                            <span>
                              {t('brokerSync.runs.autoApproved')}:{' '}
                              {run.autoApprovedCount ?? '—'}
                            </span>
                            <span>
                              {t('brokerSync.runs.staged')}:{' '}
                              {run.stagedCount ?? '—'}
                            </span>
                            <span>
                              {t('brokerSync.runs.duplicates')}:{' '}
                              {run.duplicateCount ?? '—'}
                            </span>
                            <span>
                              {t('brokerSync.runs.unsupported')}:{' '}
                              {run.unsupportedCount ?? '—'}
                            </span>
                          </div>
                          {breakdownText && (
                            <p className="text-[11px] text-fg-muted">
                              {breakdownText}
                            </p>
                          )}
                          {run.errorCode && (
                            <div className="space-y-0.5">
                              <p className="text-xs text-destructive">
                                {resolveBrokerSyncErrorCodeText(
                                  run.errorCode,
                                  t,
                                  run.provider,
                                )}
                              </p>
                              {run.errorDetail && (
                                <p className="text-[11px] text-fg-muted break-words">
                                  {run.errorDetail}
                                </p>
                              )}
                            </div>
                          )}
                          <div className="text-[11px] text-fg-muted tabular-nums">
                            {formatDateTime(run.createdAt, userTimezone)}
                          </div>
                        </Card>
                      );
                    })}
                  </div>

                  {runsQuery.data && (
                    <DataPagination
                      currentPage={runsQuery.data.pagination.page}
                      totalPages={runsQuery.data.pagination.totalPages}
                      totalItems={runsQuery.data.pagination.totalItems}
                      pageSize={runsQuery.data.pagination.pageSize}
                      onPageChange={setRunsPage}
                      isLoading={runsQuery.isFetching}
                    />
                  )}
                </>
              )}
            </TabsContent>

            <TabsContent value="dismissed" className="space-y-4">
              {dismissedQuery.isLoading ? (
                <Card className="p-8 flex items-center justify-center gap-2 text-sm text-fg-muted">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('common.loading')}
                </Card>
              ) : dismissedQuery.isError ? (
                <ErrorState
                  code={errorReferenceCode(dismissedQuery.error)}
                  onRetry={() => void dismissedQuery.refetch()}
                />
              ) : dismissedItems.length === 0 ? (
                <>
                  <Card>
                    <EmptyState
                      icon={X}
                      title={t('brokerSync.empty.dismissedTitle')}
                      description={t('brokerSync.empty.dismissedDesc')}
                    />
                  </Card>
                  {dismissedQuery.data &&
                    dismissedQuery.data.pagination.totalItems > 0 && (
                      <DataPagination
                        currentPage={dismissedQuery.data.pagination.page}
                        totalPages={dismissedQuery.data.pagination.totalPages}
                        totalItems={dismissedQuery.data.pagination.totalItems}
                        pageSize={dismissedQuery.data.pagination.pageSize}
                        onPageChange={setDismissedPage}
                        isLoading={dismissedQuery.isFetching}
                      />
                    )}
                </>
              ) : (
                <>
                  <PendingItemList
                    items={dismissedItems}
                    mode="dismissed"
                    userTimezone={userTimezone}
                    tags={tags}
                    positionsById={positionsById}
                    selectedIds={new Set()}
                    busy={anyActionBusy}
                    onToggleSelect={() => undefined}
                    onToggleSelectAll={() => undefined}
                    onEdit={setEditingItem}
                    onApprove={() => undefined}
                    onDismiss={() => undefined}
                    onRestore={(item) => void handleRestore(item)}
                  />
                  {dismissedQuery.data && (
                    <DataPagination
                      currentPage={dismissedQuery.data.pagination.page}
                      totalPages={dismissedQuery.data.pagination.totalPages}
                      totalItems={dismissedQuery.data.pagination.totalItems}
                      pageSize={dismissedQuery.data.pagination.pageSize}
                      onPageChange={setDismissedPage}
                      isLoading={dismissedQuery.isFetching}
                    />
                  )}
                </>
              )}
            </TabsContent>
          </Tabs>
        </>
      )}

      <AnimatePresence>
        {bulkBarVisible && (
          <motion.div
            initial={{ y: 100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 100, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-xl"
          >
            <div className="bg-surface border border-border rounded-lg shadow-[var(--shadow-pop)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-fg-subtle">
                <span>
                  {t('brokerSync.bulk.selected', {
                    count: selectedItems.length,
                  })}
                </span>
                {invalidSelectedCount > 0 && (
                  <span className="block text-xs text-destructive">
                    {t('brokerSync.bulk.invalidSelected', {
                      count: invalidSelectedCount,
                    })}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds(new Set())}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={anyActionBusy}
                  onClick={() =>
                    void handleDismissIds(selectedItems.map((i) => i.id))
                  }
                >
                  <X className="w-3.5 h-3.5" />
                  {dismissMutation.isPending
                    ? t('brokerSync.actions.dismissing')
                    : t('brokerSync.actions.dismiss')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={anyActionBusy || invalidSelectedCount > 0}
                  onClick={() =>
                    void handleApproveIds(selectedItems.map((i) => i.id))
                  }
                >
                  <Check className="w-3.5 h-3.5" />
                  {approveMutation.isPending
                    ? t('brokerSync.actions.approving')
                    : t('brokerSync.actions.approve')}
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <IbkrConnectionDialog
        open={ibkrDialogOpen}
        onOpenChange={setIbkrDialogOpen}
        connection={ibkrConnection}
      />

      <FutuConnectionDialog
        open={futuDialogOpen}
        onOpenChange={setFutuDialogOpen}
        connection={futuConnection}
      />

      <BulkSyncDialog
        open={bulkSyncOpen}
        onOpenChange={setBulkSyncOpen}
        provider={bulkSyncProvider}
        mode={bulkSyncMode}
        runs={[...recentRuns, ...runs]}
        latestRun={recentRuns[0] ?? null}
        hasRunningRun={runningByProvider[bulkSyncProvider] !== null}
        onStarted={() => setRunsPage(1)}
      />

      <PendingItemEditDialog
        open={editingItem !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEditingItem(null);
        }}
        item={editingItem}
        userTimezone={userTimezone}
        reportTimezone={editingReportTimezone}
        tags={tags}
        positions={positionOptions}
        onApproved={(approvedId) => {
          setSelectedIds((prev) => {
            if (!prev.has(approvedId)) return prev;
            const next = new Set(prev);
            next.delete(approvedId);
            return next;
          });
          stepBackIfPageCleared(
            1,
            pendingItems.length,
            pendingPage,
            setPendingPage,
          );
        }}
      />
    </div>
  );
}
