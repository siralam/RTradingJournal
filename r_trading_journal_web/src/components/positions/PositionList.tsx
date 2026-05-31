import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ClosedPosition,
  OpenPosition,
  PositionMetadata,
  PositionRecord,
} from '../../types';
import { Decimal } from '../../utils/decimal';
import {
  useBulkDeletePositions,
  useOpenPositions,
  useClosedPositions,
  useTags,
  useUserSettings,
  useFxRates,
  usePortfolioMetrics,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ds-primitives/button';
import { Input } from '../ds-primitives/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ds-primitives/card';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../ds-primitives/tabs';
import { Plus, TrendingUp, TrendingDown, Search, X, Clock } from 'lucide-react';
import { Badge } from '../ds-primitives/badge';
import { PositionCard } from '../PositionCard';
import { PositionListShimmer } from '../LoadingShimmers';
import { EmptyState } from '../EmptyState';
import { DataPagination } from '../DataPagination';
import {
  PositionTable,
  type OpenPositionSortBy,
  type OpenPositionSortDir,
  type DeltaMode,
} from './PositionTable';
import {
  positionAlphaFraction,
  toBaseCurrency,
} from '../../utils/calculations';
import {
  ClosedPositionTable,
  type ClosedPositionSortBy,
  type ClosedPositionSortDir,
} from './ClosedPositionTable';
import { ClosedPositionCard } from './ClosedPositionCard';
import { ClosedPositionSortControl } from './ClosedPositionSortControl';
import { OpenPositionSortControl } from './OpenPositionSortControl';
import { PositionDetailDialog } from './PositionDetailDialog';
import { AddPositionDialog } from './AddPositionDialog';
import { PositionBulkActions } from './PositionBulkActions';
import { OpenPositionsSnapshot } from './OpenPositionsSnapshot';
import { OpenPositionsTagFilter } from './OpenPositionsTagFilter';
import {
  TransactionFormDialog,
  type PositionForTxnForm,
} from '../transactions/TransactionFormDialog';

const MATERIAL_TAB_TRIGGER =
  'rounded-none border-0 border-b-2 border-transparent bg-transparent shadow-none px-4 py-2 h-auto text-fg-muted hover:text-fg data-[state=active]:bg-transparent data-[state=active]:border-primary data-[state=active]:text-fg data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent dark:data-[state=active]:border-primary';

const DEFAULT_SETTINGS = {
  currency: 'USD',
  rPercentage: new Decimal('1.0'),
  subscriptionTier: 'FREE' as const,
};

const CLOSED_PAGE_SIZE = 50;

interface PositionListProps {
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
}

export function PositionList({
  openAddDialog = false,
  onAddDialogClose,
}: PositionListProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const bulkDeletePositionsMutation = useBulkDeletePositions();

  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);
  const openQuery = useOpenPositions(true);
  const fxRatesQuery = useFxRates(
    settingsQuery.data?.currency ?? 'USD',
    settingsQuery.isSuccess,
  );
  const metricsQuery = usePortfolioMetrics(settingsQuery.isSuccess);

  // Start at lastTransactionDate desc — what the user most recently touched
  // bubbles to the top (matches the server's default open ordering). The open
  // table is always sorted by exactly one key; a header click toggles its
  // direction (see handleOpenSortByChange).
  const [openSortBy, setOpenSortBy] = useState<OpenPositionSortBy | null>(
    'lastTransactionDate',
  );
  const [openSortDir, setOpenSortDir] = useState<OpenPositionSortDir>('desc');

  // Global %/amount toggle for the "Last" price delta column (whole list).
  const [deltaMode, setDeltaMode] = useState<DeltaMode>('pct');
  const toggleDeltaMode = () =>
    setDeltaMode((m) => (m === 'pct' ? 'abs' : 'pct'));

  const [closedSortBy, setClosedSortBy] = useState<ClosedPositionSortBy | null>(
    'entryDate',
  );
  const [closedSortDir, setClosedSortDir] =
    useState<ClosedPositionSortDir>('desc');
  const [closedPage, setClosedPage] = useState(1);

  // Open search is live (filters client-side as you type — the full open list
  // is already loaded). `openSearchQuery` is the trimmed value used for
  // matching; the input binds to `openSearchInput`.
  const [openSearchInput, setOpenSearchInput] = useState('');
  const openSearchQuery = openSearchInput.trim().toLowerCase();
  // Multi-select tag filter (AND semantics) for the open table only.
  const [activeTagIds, setActiveTagIds] = useState<string[]>([]);

  const [closedSearchInput, setClosedSearchInput] = useState('');
  const [closedSearchQuery, setClosedSearchQuery] = useState('');

  const closedQuery = useClosedPositions(
    closedSortBy,
    closedSortDir,
    closedPage,
    CLOSED_PAGE_SIZE,
    closedSearchQuery || undefined,
    true,
  );

  const tags = tagsQuery.data ?? [];
  const settings = settingsQuery.data ?? DEFAULT_SETTINGS;
  const openPositionsRaw = openQuery.data ?? [];
  const closedPositionsRaw = closedQuery.data?.data ?? [];
  const fxRates = fxRatesQuery.data?.rates ?? null;

  const isOpenLoading = openQuery.isLoading || tagsQuery.isLoading;
  // Drop `isFetching` here so paginate / sort interactions keep the previous
  // page visible instead of flashing a full-page shimmer; `DataPagination`
  // already renders its own subtle loading indicator off `isFetching`.
  const isClosedLoading = closedQuery.isLoading || tagsQuery.isLoading;

  const positionRecordsById = useMemo(() => {
    const out: Record<string, PositionRecord> = {};
    for (const p of openPositionsRaw) out[p.id] = p;
    for (const p of closedPositionsRaw) out[p.id] = p;
    return out;
  }, [openPositionsRaw, closedPositionsRaw]);

  const positionMetadataByTicker = useMemo(() => {
    const out: Record<string, PositionMetadata> = {};
    for (const p of openPositionsRaw) {
      out[p.ticker] = positionToMetadata(p);
    }
    for (const p of closedPositionsRaw) {
      out[p.ticker] = positionToMetadata(p);
    }
    return out;
  }, [openPositionsRaw, closedPositionsRaw]);

  const txnFormPositions: PositionForTxnForm[] = useMemo(
    () => [
      ...openPositionsRaw,
      ...closedPositionsRaw.map((c) => ({
        id: c.id,
        ticker: c.ticker,
        assetType: c.assetType,
        currency: c.currency,
        tags: c.tags,
        entryDate: c.entryDate,
        exitDate: c.exitDate,
        isOpen: false,
      })),
    ],
    [openPositionsRaw, closedPositionsRaw],
  );

  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);

  const [viewingPosition, setViewingPosition] = useState<
    OpenPosition | ClosedPosition | null
  >(null);
  const [isDetailDialogOpen, setIsDetailDialogOpen] = useState(false);

  const [addTxnPositionId, setAddTxnPositionId] = useState<string | null>(null);
  const [isAddTxnDialogOpen, setIsAddTxnDialogOpen] = useState(false);

  const handleAddTransaction = (positionId: string) => {
    setAddTxnPositionId(positionId);
    setIsAddTxnDialogOpen(true);
  };

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (openAddDialog) setIsAddDialogOpen(true);
  }, [openAddDialog]);

  useEffect(() => {
    if (!isAddDialogOpen && onAddDialogClose) onAddDialogClose();
  }, [isAddDialogOpen, onAddDialogClose]);

  // Clamp the closed-tab page if the total drops below the current cursor
  // (e.g. user deletes the last row on the last page, refetch shrinks the
  // total). Without this the user lands on an empty page with the
  // pagination control hidden (totalPages <= 1) — no way back.
  useEffect(() => {
    const totalPages = closedQuery.data?.pagination.totalPages;
    if (totalPages !== undefined && closedPage > Math.max(1, totalPages)) {
      setClosedPage(Math.max(1, totalPages));
    }
  }, [closedQuery.data?.pagination.totalPages, closedPage]);

  const getPositionRecordById = (id: string) => positionRecordsById[id];

  // Tag id → name, for searching by tag and labelling the filter chips.
  const tagNameById = useMemo(() => {
    const out: Record<string, string> = {};
    for (const tag of tags) out[tag.id] = tag.name;
    return out;
  }, [tags]);

  // Tags actually present on the open positions — the only ones worth offering
  // as filter chips (in the tags' configured order).
  const openTagOptions = useMemo(() => {
    const present = new Set<string>();
    for (const p of openPositionsRaw) for (const id of p.tags) present.add(id);
    return tags.filter((tag) => present.has(tag.id));
  }, [openPositionsRaw, tags]);

  const matchesSearch = (p: OpenPosition, query: string): boolean => {
    if (p.ticker.toLowerCase().includes(query)) return true;
    if (p.assetType.toLowerCase().includes(query)) return true;
    if ((p.remarks ?? '').toLowerCase().includes(query)) return true;
    // Match the tag's display name, not its opaque id.
    return p.tags.some((id) =>
      (tagNameById[id] ?? '').toLowerCase().includes(query),
    );
  };

  const filterOpen = (list: OpenPosition[]) => {
    return list.filter((p) => {
      if (openSearchQuery && !matchesSearch(p, openSearchQuery)) return false;
      // AND semantics: a position must carry EVERY active tag.
      if (
        activeTagIds.length &&
        !activeTagIds.every((id) => p.tags.includes(id))
      )
        return false;
      return true;
    });
  };

  // Default ordering, used when `openSortBy === null` and as the
  // tiebreak across every other column: entryDate desc → createdAt desc.
  const defaultOpenCompare = (a: OpenPosition, b: OpenPosition): number => {
    const entryCmp =
      new Date(b.entryDate).getTime() - new Date(a.entryDate).getTime();
    if (entryCmp !== 0) return entryCmp;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  };

  const sortOpenPositions = (list: OpenPosition[]) => {
    if (openSortBy === null) {
      return [...list].sort(defaultOpenCompare);
    }

    const dir = openSortDir === 'asc' ? 1 : -1;
    // `null` → value unavailable for this key; such rows always sort LAST,
    // regardless of direction (a missing benchmark/last-txn/size shouldn't
    // masquerade as a 0 in the middle of the list).
    const valueOf = (p: OpenPosition): number | null => {
      switch (openSortBy) {
        case 'entryDate':
          return new Date(p.entryDate).getTime();
        case 'lastTransactionDate':
          return p.lastTransactionDate
            ? new Date(p.lastTransactionDate).getTime()
            : null;
        case 'unrealisedPnl': {
          const base = toBaseCurrency(
            p.unrealisedPnl,
            p.currency,
            settings.currency,
            fxRates,
          );
          return (base ?? p.unrealisedPnl).toNumber();
        }
        case 'alpha': {
          const a = positionAlphaFraction(p);
          return a === null ? null : a.toNumber();
        }
        case 'percentOfNav':
          return p.percentOfNav.toNumber();
        case 'positionSizeInR':
          return p.positionSizeInR === null
            ? null
            : p.positionSizeInR.toNumber();
      }
    };

    return [...list].sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (av === null && bv === null) return defaultOpenCompare(a, b);
      if (av === null) return 1;
      if (bv === null) return -1;
      const cmp = (av - bv) * dir;
      if (cmp !== 0) return cmp;
      return defaultOpenCompare(a, b);
    });
  };

  // The open table is ALWAYS sorted by exactly one key (no "none" state — the
  // redesign keeps a column active at all times, defaulting to
  // lastTransactionDate desc). Clicking the active column flips direction;
  // clicking a different column starts that column at desc. Keeping a single
  // active key avoids a three-way drift between the table, the mobile sort
  // popover, and which date the first column renders.
  const handleOpenSortByChange = (next: OpenPositionSortBy) => {
    if (next !== openSortBy) {
      setOpenSortBy(next);
      setOpenSortDir('desc');
      return;
    }
    setOpenSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
  };

  // Open search + tag filter are live. Clearing selection on every change
  // prevents a bulk action from silently targeting rows the current filter
  // has hidden.
  const handleOpenSearchChange = (value: string) => {
    setOpenSearchInput(value);
    setSelectedIds(new Set());
  };

  const handleOpenClearSearch = () => {
    setOpenSearchInput('');
    setSelectedIds(new Set());
  };

  const handleToggleTagFilter = (tagId: string) => {
    setActiveTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId],
    );
    setSelectedIds(new Set());
  };

  const handleClearTagFilters = () => {
    setActiveTagIds([]);
    setSelectedIds(new Set());
  };

  const handleClosedSearch = () => {
    setClosedSearchQuery(closedSearchInput.trim());
    setClosedPage(1);
    setSelectedIds(new Set());
  };

  const handleClosedClearSearch = () => {
    setClosedSearchInput('');
    setClosedSearchQuery('');
    setClosedPage(1);
    setSelectedIds(new Set());
  };

  const openPositions = sortOpenPositions(filterOpen(openPositionsRaw));
  const closedPositions = closedPositionsRaw;

  // Whole-portfolio snapshot — ALWAYS over every open position, never the
  // filtered subset (a portfolio summary, not a view summary). Winners/losers
  // read the position-currency P&L sign (currency-invariant). The unrealised
  // total needs FX; if any leg can't be converted it stays null → "--" rather
  // than a partial/fabricated figure.
  const openSnapshot = useMemo(() => {
    let unrealizedPnl: Decimal | null = new Decimal(0);
    let winners = 0;
    let losers = 0;
    for (const p of openPositionsRaw) {
      if (p.unrealisedPnl.gt(0)) winners += 1;
      else if (p.unrealisedPnl.lt(0)) losers += 1;
      if (unrealizedPnl !== null) {
        const base = toBaseCurrency(
          p.unrealisedPnl,
          p.currency,
          settings.currency,
          fxRates,
        );
        unrealizedPnl = base === null ? null : unrealizedPnl.add(base);
      }
    }
    return {
      unrealizedPnl,
      winners,
      losers,
      openCount: openPositionsRaw.length,
    };
  }, [openPositionsRaw, settings.currency, fxRates]);

  const handleViewOpen = (position: OpenPosition) => {
    setViewingPosition(position);
    setIsDetailDialogOpen(true);
  };

  const handleViewClosed = (position: ClosedPosition) => {
    setViewingPosition(position);
    setIsDetailDialogOpen(true);
  };

  const handleToggleSelect = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => new Set([...prev, id]));
    } else {
      setSelectedIds((prev) => new Set([...prev].filter((x) => x !== id)));
    }
  };

  // Selection is keyed by id and shared across tabs/pages. Clearing on tab
  // switch, sort, and page change prevents a footgun where bulk-delete
  // would target rows the user can no longer see (or rows that belong to
  // a different list entirely).
  const handleTabChange = () => {
    setSelectedIds(new Set());
  };

  // Click cycle: none → desc → asc → none. Clicking a different column
  // starts fresh at desc.
  const handleSortByChange = (next: ClosedPositionSortBy) => {
    if (next !== closedSortBy) {
      setClosedSortBy(next);
      setClosedSortDir('desc');
    } else if (closedSortDir === 'desc') {
      setClosedSortDir('asc');
    } else {
      // asc on the active column → reset to default (no explicit sort)
      setClosedSortBy(null);
      setClosedSortDir('desc');
    }
    setClosedPage(1);
    setSelectedIds(new Set());
  };

  const handleSortDirChange = (next: ClosedPositionSortDir) => {
    setClosedSortDir(next);
    setClosedPage(1);
    setSelectedIds(new Set());
  };

  const handleClosedPageChange = (page: number) => {
    setClosedPage(page);
    setSelectedIds(new Set());
  };

  const handleBulkDelete = async () => {
    const positionIds = Array.from(selectedIds);

    if (positionIds.length === 0) {
      dialog.error(t('positions.noPositionsToDelete'));
      return;
    }

    const confirmed = await dialog.showDialog({
      title: t('positions.bulkDeleteTitle'),
      message: t('positions.bulkDeleteMessage', {
        count: positionIds.length,
      }),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });

    if (!confirmed) return;

    try {
      await bulkDeletePositionsMutation.mutateAsync(positionIds);
      setSelectedIds(new Set());
    } catch (error) {
      console.error('Error deleting positions:', error);
      dialog.error(t('positions.bulkDeleteFailed'));
    }
  };

  const viewMetadata: PositionMetadata = viewingPosition
    ? (positionMetadataByTicker[viewingPosition.ticker] ?? {})
    : {};
  const viewRecord = viewingPosition
    ? (getPositionRecordById(viewingPosition.id) ?? null)
    : null;
  const viewEntryDateTime = viewRecord ? new Date(viewRecord.entryDate) : null;

  const closedTotalPages = closedQuery.data?.pagination.totalPages ?? 0;
  const closedTotalItems = closedQuery.data?.pagination.totalItems ?? 0;

  return (
    <div className="space-y-4 md:space-y-6">
      <Tabs defaultValue="open" onValueChange={handleTabChange}>
        <TabsList className="bg-transparent p-0 h-auto rounded-none w-fit justify-start gap-0 border-0">
          <TabsTrigger value="open" className={MATERIAL_TAB_TRIGGER}>
            {openQuery.isSuccess
              ? t('positions.openCount', { count: openPositionsRaw.length })
              : t('positions.openLabel')}
          </TabsTrigger>
          <TabsTrigger value="closed" className={MATERIAL_TAB_TRIGGER}>
            {t('positions.closedLabel')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="open">
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <CardTitle>{t('positions.openTitle')}</CardTitle>
                  <CardDescription className="hidden md:block">
                    {t('positions.openDescription')}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <OpenPositionSortControl
                    sortBy={openSortBy}
                    sortDir={openSortDir}
                    onSortByChange={setOpenSortBy}
                    onSortDirChange={setOpenSortDir}
                  />
                  <Button
                    onClick={() => setIsAddDialogOpen(true)}
                    className="bg-primary hover:bg-primary/90"
                  >
                    <Plus className="w-4 h-4 mr-1 md:mr-2" />
                    {t('actions.addPosition')}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {!isOpenLoading && openPositionsRaw.length > 0 && (
                <div className="mb-4">
                  <OpenPositionsSnapshot
                    marketExposure={metricsQuery.data?.marketExposure ?? null}
                    unrealizedPnl={openSnapshot.unrealizedPnl}
                    openCount={openSnapshot.openCount}
                    winners={openSnapshot.winners}
                    losers={openSnapshot.losers}
                    baseCurrency={settings.currency}
                  />
                </div>
              )}

              <div className="flex items-center gap-3 mb-4">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <Input
                    type="text"
                    placeholder={t('positions.searchPlaceholder')}
                    value={openSearchInput}
                    onChange={(e) => handleOpenSearchChange(e.target.value)}
                    className="pl-10 pr-10"
                  />
                  {openSearchInput && (
                    <button
                      onClick={handleOpenClearSearch}
                      className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {!isOpenLoading && openPositionsRaw.length > 0 && (
                  <div className="shrink-0 text-xs text-fg-muted whitespace-nowrap tabular-nums">
                    {t('positions.countMeta', {
                      shown: openPositions.length,
                      total: openPositionsRaw.length,
                    })}
                  </div>
                )}
              </div>

              {openTagOptions.length > 0 && (
                <div className="mb-4">
                  <OpenPositionsTagFilter
                    tags={openTagOptions}
                    activeTagIds={activeTagIds}
                    onToggle={handleToggleTagFilter}
                    onClear={handleClearTagFilters}
                  />
                </div>
              )}

              {isOpenLoading ? (
                <PositionListShimmer />
              ) : openPositions.length > 0 ? (
                <>
                  <PositionTable
                    positions={openPositions}
                    tags={tags}
                    baseCurrency={settings.currency}
                    fxRates={fxRates}
                    selectedIds={selectedIds}
                    onToggleSelect={handleToggleSelect}
                    selectAllChecked={
                      openPositions.length > 0 &&
                      openPositions.every((p) => selectedIds.has(p.id))
                    }
                    selectAllIndeterminate={
                      openPositions.some((p) => selectedIds.has(p.id)) &&
                      !openPositions.every((p) => selectedIds.has(p.id))
                    }
                    onSelectAllChange={(checked) => {
                      if (checked) {
                        setSelectedIds(
                          new Set([
                            ...selectedIds,
                            ...openPositions.map((p) => p.id),
                          ]),
                        );
                      } else {
                        const openIds = new Set(openPositions.map((p) => p.id));
                        setSelectedIds(
                          new Set(
                            [...selectedIds].filter((id) => !openIds.has(id)),
                          ),
                        );
                      }
                    }}
                    onView={handleViewOpen}
                    onAddTransaction={handleAddTransaction}
                    positionMetadata={positionMetadataByTicker}
                    sortBy={openSortBy}
                    sortDir={openSortDir}
                    onSortChange={handleOpenSortByChange}
                    deltaMode={deltaMode}
                    onToggleDeltaMode={toggleDeltaMode}
                  />

                  <div className="md:hidden space-y-3">
                    {openPositions.map((position) => (
                      <PositionCard
                        key={position.id}
                        position={position}
                        tags={tags}
                        currency={settings.currency}
                        positionCurrency={
                          positionMetadataByTicker[position.ticker]?.currency
                        }
                        baseCurrency={settings.currency}
                        fxRates={fxRates}
                        entryDate={new Date(position.entryDate)}
                        onView={() => handleViewOpen(position)}
                        onAddTransaction={() =>
                          handleAddTransaction(position.id)
                        }
                      />
                    ))}
                  </div>
                </>
              ) : openPositionsRaw.length > 0 ? (
                // Positions exist, but the active search / tag filter hides
                // them all — distinct from having no open positions at all.
                <EmptyState
                  icon={Search}
                  title={t('positions.noFilterMatches')}
                  description={t('positions.noFilterMatchesDescription')}
                />
              ) : (
                <EmptyState
                  icon={TrendingUp}
                  title={t('positions.noOpenPositions')}
                  description={t('positions.noOpenDescription')}
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="closed">
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <CardTitle>{t('positions.closedTitle')}</CardTitle>
                  <CardDescription className="hidden md:block">
                    {t('positions.closedDescription')}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <ClosedPositionSortControl
                    sortBy={closedSortBy}
                    sortDir={closedSortDir}
                    onSortByChange={(value) => {
                      handleSortByChange(value);
                    }}
                    onSortDirChange={handleSortDirChange}
                  />
                  <Button
                    onClick={() => setIsAddDialogOpen(true)}
                    className="bg-primary hover:bg-primary/90"
                  >
                    <Plus className="w-4 h-4 mr-1 md:mr-2" />
                    {t('actions.addPosition')}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex gap-2 mb-4">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <Input
                    type="text"
                    placeholder={t('positions.searchPlaceholder')}
                    value={closedSearchInput}
                    onChange={(e) => setClosedSearchInput(e.target.value)}
                    onKeyPress={(e) =>
                      e.key === 'Enter' && handleClosedSearch()
                    }
                    className="pl-10 pr-10"
                  />
                  {closedSearchInput && (
                    <button
                      onClick={handleClosedClearSearch}
                      className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <Button onClick={handleClosedSearch}>
                  {t('common.search')}
                </Button>
              </div>

              {closedSearchQuery && (
                <div className="mb-4 text-sm text-gray-600">
                  {t('common.showingResultsFor')}{' '}
                  <span className="font-medium">"{closedSearchQuery}"</span>
                </div>
              )}

              {isClosedLoading ? (
                <PositionListShimmer />
              ) : closedPositions.length > 0 ? (
                <>
                  <ClosedPositionTable
                    positions={closedPositions}
                    tags={tags}
                    baseCurrency={settings.currency}
                    fxRates={fxRates}
                    selectedIds={selectedIds}
                    onToggleSelect={handleToggleSelect}
                    selectAllChecked={
                      closedPositions.length > 0 &&
                      closedPositions.every((p) => selectedIds.has(p.id))
                    }
                    selectAllIndeterminate={
                      closedPositions.some((p) => selectedIds.has(p.id)) &&
                      !closedPositions.every((p) => selectedIds.has(p.id))
                    }
                    onSelectAllChange={(checked) => {
                      if (checked) {
                        setSelectedIds(
                          new Set([
                            ...selectedIds,
                            ...closedPositions.map((p) => p.id),
                          ]),
                        );
                      } else {
                        const closedIdSet = new Set(
                          closedPositions.map((p) => p.id),
                        );
                        setSelectedIds(
                          new Set(
                            [...selectedIds].filter(
                              (id) => !closedIdSet.has(id),
                            ),
                          ),
                        );
                      }
                    }}
                    onView={handleViewClosed}
                    onAddTransaction={handleAddTransaction}
                    sortBy={closedSortBy}
                    sortDir={closedSortDir}
                    onSortChange={handleSortByChange}
                  />

                  <div className="md:hidden space-y-3">
                    {closedPositions.map((position) => (
                      <ClosedPositionCard
                        key={position.id}
                        position={position}
                        tags={tags}
                        baseCurrency={settings.currency}
                        fxRates={fxRates}
                        isSelected={selectedIds.has(position.id)}
                        onToggleSelect={(checked) =>
                          handleToggleSelect(position.id, checked)
                        }
                        onView={() => handleViewClosed(position)}
                        onAddTransaction={() =>
                          handleAddTransaction(position.id)
                        }
                      />
                    ))}
                  </div>
                </>
              ) : (
                <EmptyState
                  icon={TrendingDown}
                  title={t('positions.noClosedPositions')}
                  description={t('positions.noClosedDescription')}
                />
              )}

              {closedTotalPages > 1 && (
                <DataPagination
                  currentPage={closedPage}
                  totalPages={closedTotalPages}
                  totalItems={closedTotalItems}
                  pageSize={CLOSED_PAGE_SIZE}
                  onPageChange={handleClosedPageChange}
                  isLoading={closedQuery.isFetching}
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {settings.subscriptionTier === 'FREE' && (
        <div className="flex justify-end">
          <Badge variant="secondary" className="gap-1 text-xs font-normal">
            <Clock className="h-3 w-3" />
            {t('marketData.delayedPrices')}
          </Badge>
        </div>
      )}

      <PositionDetailDialog
        isOpen={isDetailDialogOpen}
        onOpenChange={setIsDetailDialogOpen}
        position={viewingPosition}
        positionRecord={viewRecord}
        metadata={viewMetadata}
        tags={tags}
        entryDateTime={viewEntryDateTime}
        rPercentage={settings.rPercentage}
        baseCurrency={settings.currency}
        fxRates={fxRates}
        nav={metricsQuery.data?.nav ?? null}
        onAddTransaction={
          viewingPosition
            ? () => handleAddTransaction(viewingPosition.id)
            : undefined
        }
      />

      <AddPositionDialog
        isOpen={isAddDialogOpen}
        onOpenChange={setIsAddDialogOpen}
        tags={tags}
        currency={settings.currency}
        rPercentage={settings.rPercentage}
      />

      <TransactionFormDialog
        isOpen={isAddTxnDialogOpen}
        onOpenChange={setIsAddTxnDialogOpen}
        positions={txnFormPositions}
        tags={tags}
        editingTransaction={null}
        defaultPositionId={addTxnPositionId}
      />

      <PositionBulkActions
        selectedCount={selectedIds.size}
        onClear={() => setSelectedIds(new Set())}
        onDelete={handleBulkDelete}
        isDeleting={bulkDeletePositionsMutation.isPending}
      />
    </div>
  );
}

function positionToMetadata(p: PositionRecord): PositionMetadata {
  return {
    id: p.id,
    initialStopLoss: p.initialStopLoss,
    currentStopLoss: p.currentStopLoss,
    exchange: p.exchange,
    currency: p.currency,
    entryDateTime: p.entryDate,
    remarks: p.remarks ?? undefined,
  };
}
