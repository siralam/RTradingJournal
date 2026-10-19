import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ClosedPosition, OpenPosition, PositionRecord } from '../../types';
import { Decimal } from '../../utils/decimal';
import {
  useBulkDeletePositions,
  useDeletePosition,
  useOpenPositions,
  useClosedPositions,
  useTags,
  useUserSettings,
  useFxRates,
  usePortfolioMetrics,
  useUserTimezone,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Input } from '../ds-primitives/input';
import { Card, Segmented, DateRangeFilter, type DateRangeValue } from '../ds';
import { Search, X, Clock, Inbox, Briefcase, Plus, Upload } from 'lucide-react';
import { Badge } from '../ds-primitives/badge';
import { OpenPositionCard } from './OpenPositionCard';
import { PositionListShimmer } from '../LoadingShimmers';
import { ErrorState } from '../ErrorState';
import { DataPagination } from '../DataPagination';
import {
  PositionTable,
  type OpenPositionSortBy,
  type OpenPositionSortDir,
  type DeltaMode,
} from './PositionTable';
import {
  benchmarkDiffFraction,
  computeRValue,
  positionReturnFraction,
  toBaseCurrency,
} from '../../utils/calculations';
import { presetToDateRange } from './closedDateRange';
import { errorReferenceCode } from '../../utils/api';
import { PositionState, type PositionStateAction } from './PositionState';
import {
  ClosedPositionTable,
  type ClosedPositionSortBy,
  type ClosedPositionSortDir,
} from './ClosedPositionTable';
import { ClosedPositionCard } from './ClosedPositionCard';
import { MobileSortControl, type MobileSortOption } from './MobileSortControl';
import { PositionDetailDialog } from './PositionDetailDialog';
import { AddPositionDialog } from './AddPositionDialog';
import { PositionBulkActions } from './PositionBulkActions';
import { OpenPositionsSnapshot } from './OpenPositionsSnapshot';
import { TargetAllocationValue } from './TargetAllocationValue';
import { PositionsTagFilter } from './PositionsTagFilter';
import { appliedTagPicks } from './tagFilter';
import {
  TransactionFormDialog,
  type PositionForTxnForm,
} from '../transactions/TransactionFormDialog';

const DEFAULT_SETTINGS = {
  currency: 'USD',
  rPercentage: new Decimal('1.0'),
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
  const navigate = useNavigate();
  const dialog = useDialog();
  const bulkDeletePositionsMutation = useBulkDeletePositions();
  const deletePositionMutation = useDeletePosition();

  // The import dialog is owned by the authenticated layout; open it via the
  // shared `?action=import` URL trigger (same convention as `?action=add`).
  const handleShowImport = () => navigate('/positions?action=import');

  // Localized reference pill for the error states (e.g. "Error · 503"). The util
  // returns only a user-safe token; the translated label lives here in the view.
  const errorRefLabel = (error: unknown): string | undefined => {
    const code = errorReferenceCode(error);
    return code ? t('errors.referenceCode', { code }) : undefined;
  };

  const tz = useUserTimezone() ?? 'UTC';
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

  // Open / Closed sub-tab (segmented control).
  const [subtab, setSubtab] = useState<'open' | 'closed'>('open');

  // Selection is keyed by id and shared across tabs/pages; declared early so the
  // closed-tab reset effects can clear it.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Closed tab: one sort key active (default exit-date desc — most recently
  // closed first). All filtering/sorting/paging is SERVER-side (a heavy user
  // can have a huge closed history).
  const [closedSortBy, setClosedSortBy] = useState<ClosedPositionSortBy>(
    'lastTransactionDate',
  );
  const [closedSortDir, setClosedSortDir] =
    useState<ClosedPositionSortDir>('desc');
  const [closedFilter, setClosedFilter] = useState<'all' | 'wins' | 'losses'>(
    'all',
  );
  const [closedRange, setClosedRange] = useState<DateRangeValue>({
    preset: 'all',
    custom: { from: '', to: '' },
  });
  const [closedPage, setClosedPage] = useState(1);
  // Closed tag filter (AND semantics), applied SERVER-side like every other
  // closed filter, so it works across all pages.
  const [closedTagIds, setClosedTagIds] = useState<string[]>([]);
  const [closedPageSize, setClosedPageSize] = useState(CLOSED_PAGE_SIZE);

  // Open search is live (filters client-side as you type — the full open list
  // is already loaded). `openSearchQuery` is the trimmed value used for
  // matching; the input binds to `openSearchInput`.
  const [openSearchInput, setOpenSearchInput] = useState('');
  const openSearchQuery = openSearchInput.trim().toLowerCase();
  // Multi-select tag filter (AND semantics) for the open table. The closed
  // table keeps its own picks (`closedTagIds`), like it keeps its own search.
  const [activeTagIds, setActiveTagIds] = useState<string[]>([]);

  // Closed search is server-side, so debounce the input → query (no request per
  // keystroke). When the query settles we also reset to page 1 and clear the
  // selection IN THE SAME batched update, so we never fetch the old page of the
  // new result set. Every other param change does the same via its handler
  // (`resetClosedToFirstPage`) — never a lagging effect.
  const [closedSearchInput, setClosedSearchInput] = useState('');
  const [closedSearchQuery, setClosedSearchQuery] = useState('');
  useEffect(() => {
    const id = setTimeout(() => {
      setClosedSearchQuery(closedSearchInput.trim());
      setClosedPage(1);
      setSelectedIds(new Set());
    }, 300);
    return () => clearTimeout(id);
  }, [closedSearchInput]);

  const closedDateBounds = useMemo(
    // `now` is captured per range selection (not per render) to keep the query
    // key stable; rolling windows therefore anchor to when the preset was
    // picked — fine for a historical list (the lower bound only loosens).
    // Bounds are journal-tz instants (ADR-30), so re-resolve if the tz changes.
    () => presetToDateRange(closedRange, new Date(), tz),
    [closedRange, tz],
  );
  // The closed chips are all of the user's tags, so a pick stops filtering
  // once its tag is deleted.
  const closedTagFilter = useMemo(
    () => appliedTagPicks(closedTagIds, tagsQuery.data),
    [closedTagIds, tagsQuery.data],
  );
  const closedHasFilters =
    closedSearchQuery !== '' ||
    closedFilter !== 'all' ||
    closedRange.preset !== 'all' ||
    closedTagFilter.length > 0;

  const closedQuery = useClosedPositions({
    sortBy: closedSortBy,
    sortDir: closedSortDir,
    page: closedPage,
    pageSize: closedPageSize,
    search: closedSearchQuery || undefined,
    filter: closedFilter,
    dateFrom: closedDateBounds.dateFrom,
    dateTo: closedDateBounds.dateTo,
    tagIds: closedTagFilter,
  });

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
        // Closed positions are flat — no current holding to fill from, so the
        // quantity chip stays hidden for them.
        quantity: null,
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

  useEffect(() => {
    if (openAddDialog) setIsAddDialogOpen(true);
  }, [openAddDialog]);

  useEffect(() => {
    if (!isAddDialogOpen && onAddDialogClose) onAddDialogClose();
  }, [isAddDialogOpen, onAddDialogClose]);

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

  // The open chips are only tags on open positions, so a pick also stops
  // filtering once its last open position closes.
  const openTagFilter = appliedTagPicks(activeTagIds, openTagOptions);

  const matchesSearch = (p: OpenPosition, query: string): boolean => {
    if (p.ticker.toLowerCase().includes(query)) return true;
    if (p.assetType.toLowerCase().includes(query)) return true;
    // Match the human-readable asset name shown under the symbol (e.g. "Apple").
    if ((p.assetName ?? '').toLowerCase().includes(query)) return true;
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
        openTagFilter.length &&
        !openTagFilter.every((id) => p.tags.includes(id))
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
        case 'totalPnl': {
          // Null (no current price → P&L unknowable) sorts to the end like
          // every other unavailable key, never as a fabricated 0.
          if (p.totalPnl === null) return null;
          const base = toBaseCurrency(
            p.totalPnl,
            p.currency,
            settings.currency,
            fxRates,
          );
          return (base ?? p.totalPnl).toNumber();
        }
        case 'positionReturn': {
          const r = positionReturnFraction(p);
          return r === null ? null : r.toNumber();
        }
        case 'benchmarkDiff': {
          // Δ = position% − benchmark%. Null (no benchmark / no price data) →
          // sorts to the end via the null handling below.
          const d = benchmarkDiffFraction(p);
          return d === null ? null : d.toNumber();
        }
        case 'percentOfNav':
          // Null while any live price is missing (NAV unknowable) → end.
          return p.percentOfNav === null ? null : p.percentOfNav.toNumber();
        case 'targetNavPercent':
          // Raw user-set target allocation. Null (no target) → sorts to the
          // end via the null handling below, never a fabricated 0.
          return p.targetNavPercent === null
            ? null
            : p.targetNavPercent.toNumber();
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

  // The desktop "Performance" header is ONE control over TWO sort keys, cycling
  // four states per click: position % desc → position % asc → Δ-vs-benchmark
  // desc → Δ asc → loop. Entering from any other column starts at position %
  // desc. (Mobile keeps the two keys as separate sort-menu options instead.)
  const handleOpenPerfCycle = () => {
    if (openSortBy === 'positionReturn') {
      if (openSortDir === 'desc') {
        setOpenSortDir('asc');
      } else {
        setOpenSortBy('benchmarkDiff');
        setOpenSortDir('desc');
      }
      return;
    }
    if (openSortBy === 'benchmarkDiff') {
      if (openSortDir === 'desc') {
        setOpenSortDir('asc');
      } else {
        setOpenSortBy('positionReturn');
        setOpenSortDir('desc');
      }
      return;
    }
    setOpenSortBy('positionReturn');
    setOpenSortDir('desc');
  };

  // The desktop "% NAV" header is ONE control over TWO sort keys, cycling four
  // states per click: % of NAV desc → asc → target-allocation % desc → asc →
  // loop. Entering from any other column starts at % of NAV desc. (Mobile keeps
  // the two keys as separate sort-menu options instead.)
  const handleOpenNavCycle = () => {
    if (openSortBy === 'percentOfNav') {
      if (openSortDir === 'desc') {
        setOpenSortDir('asc');
      } else {
        setOpenSortBy('targetNavPercent');
        setOpenSortDir('desc');
      }
      return;
    }
    if (openSortBy === 'targetNavPercent') {
      if (openSortDir === 'desc') {
        setOpenSortDir('asc');
      } else {
        setOpenSortBy('percentOfNav');
        setOpenSortDir('desc');
      }
      return;
    }
    setOpenSortBy('percentOfNav');
    setOpenSortDir('desc');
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

  // Clears BOTH open filters at once (search + tags) — used by the no-match
  // state's "Clear filters" action.
  const handleOpenClearAllFilters = () => {
    setOpenSearchInput('');
    setActiveTagIds([]);
    setSelectedIds(new Set());
  };

  // Closed search/filter/range just set state; the debounce + the param-change
  // effect (above) own resetting the page and clearing the selection.
  // A new result set (filter / range / sort / search change) must restart at
  // page 1 with a fresh selection. Called in the SAME batched update as the
  // param change so the query never fetches the old page of the new set.
  const resetClosedToFirstPage = () => {
    setClosedPage(1);
    setSelectedIds(new Set());
  };

  const handleClosedFilterChange = (next: 'all' | 'wins' | 'losses') => {
    setClosedFilter(next);
    resetClosedToFirstPage();
  };

  const handleClosedRangeChange = (next: DateRangeValue) => {
    setClosedRange(next);
    resetClosedToFirstPage();
  };

  const handleToggleClosedTagFilter = (tagId: string) => {
    setClosedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId],
    );
    resetClosedToFirstPage();
  };

  const handleClearClosedTagFilters = () => {
    setClosedTagIds([]);
    resetClosedToFirstPage();
  };

  const handleClosedPageSizeChange = (next: number) => {
    setClosedPageSize(next);
    resetClosedToFirstPage();
  };

  // Clearing the search flushes immediately (bypasses the debounce).
  const handleClosedClearSearch = () => {
    setClosedSearchInput('');
    setClosedSearchQuery('');
    resetClosedToFirstPage();
  };

  const handleClosedClearAllFilters = () => {
    setClosedSearchInput('');
    setClosedSearchQuery('');
    setClosedFilter('all');
    setClosedRange({ preset: 'all', custom: { from: '', to: '' } });
    setClosedTagIds([]);
    resetClosedToFirstPage();
  };

  const handleClosedPageChange = (page: number) => {
    setClosedPage(page);
    setSelectedIds(new Set());
  };

  const openPositions = sortOpenPositions(filterOpen(openPositionsRaw));

  // Closed positions arrive already filtered / sorted / paginated from the
  // server; the client only renders the page. 1R size for Return (R) — null
  // when NAV is unavailable → the column shows "--".
  const closedNav = metricsQuery.data?.nav ?? null;
  const closedRValue =
    closedNav !== null ? computeRValue(closedNav, settings.rPercentage) : null;
  const closedPositions = closedPositionsRaw;
  const closedTotalPages = closedQuery.data?.pagination.totalPages ?? 0;
  const closedTotalItems = closedQuery.data?.pagination.totalItems ?? 0;

  // True only when the user has NO closed positions at all (a brand-new user) —
  // not merely when the current closed filters return nothing. Drives whether
  // the open empty state also offers Import. Only trusted once the closed query
  // has loaded with no filters applied (otherwise the count is unreliable).
  const hasNoClosedPositions =
    closedQuery.isSuccess && !closedHasFilters && closedTotalItems === 0;

  // Open empty-state CTAs: always "Add a new position"; add "Import" only for a
  // brand-new user with no positions of any kind (open OR closed).
  const openEmptyActions: PositionStateAction[] = [
    {
      label: t('positions.addNewPosition'),
      icon: <Plus className="h-4 w-4" />,
      onClick: () => setIsAddDialogOpen(true),
      variant: 'primary',
    },
  ];
  if (hasNoClosedPositions) {
    openEmptyActions.push({
      label: t('positions.import'),
      icon: <Upload className="h-4 w-4" />,
      onClick: handleShowImport,
      variant: 'ghost',
    });
  }

  // Whole-portfolio snapshot — ALWAYS over every open position, never the
  // filtered subset (a portfolio summary, not a view summary). Winners/losers
  // read the position-currency P&L sign (currency-invariant). The P&L total
  // needs FX; if any leg can't be converted it stays null → "--" rather than a
  // partial/fabricated figure. Single-value summaries use TOTAL P&L (the detail
  // dialog breaks it into unrealised / realised).
  const openSnapshot = useMemo(() => {
    let totalPnl: Decimal | null = new Decimal(0);
    let unrealisedPnl: Decimal | null = new Decimal(0);
    let winners = 0;
    let losers = 0;
    // Combined target tracker — summed over the positions that HAVE a target.
    // `targetCurrent` is their live %NAV, `targetTotal` their target %NAV. Both
    // are percentages already in base-currency terms (server-computed %NAV), so
    // no FX is involved. Shown only when `targetedCount > 0`.
    // `targetCurrent` degrades to null when any targeted position's %NAV is
    // null (live-price gap → NAV denominator unknowable) — the tracker then
    // shows a gap for the live side, never a partial sum.
    let targetCurrent: Decimal | null = new Decimal(0);
    let targetTotal = new Decimal(0);
    let targetedCount = 0;
    const addInBase = (
      acc: Decimal | null,
      value: Decimal,
      currency: string,
    ) => {
      if (acc === null) return null;
      const base = toBaseCurrency(value, currency, settings.currency, fxRates);
      return base === null ? null : acc.add(base);
    };
    for (const p of openPositionsRaw) {
      // Null P&L (no current price) counts as neither winner nor loser —
      // the same "neither" bucket a flat (0) position already occupies.
      if (p.totalPnl !== null && p.totalPnl.gt(0)) winners += 1;
      else if (p.totalPnl !== null && p.totalPnl.lt(0)) losers += 1;
      // A null P&L makes the aggregate unknowable → the whole sum gaps out.
      totalPnl =
        p.totalPnl === null
          ? null
          : addInBase(totalPnl, p.totalPnl, p.currency);
      unrealisedPnl =
        p.unrealisedPnl === null
          ? null
          : addInBase(unrealisedPnl, p.unrealisedPnl, p.currency);
      if (p.targetNavPercent !== null) {
        targetedCount += 1;
        targetCurrent =
          targetCurrent !== null && p.percentOfNav !== null
            ? targetCurrent.add(p.percentOfNav)
            : null;
        targetTotal = targetTotal.add(p.targetNavPercent);
      }
    }
    return {
      totalPnl,
      unrealisedPnl,
      winners,
      losers,
      openCount: openPositionsRaw.length,
      targetAllocation:
        targetedCount > 0
          ? { current: targetCurrent, target: targetTotal }
          : null,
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
  const handleSubtabChange = (next: 'open' | 'closed') => {
    setSubtab(next);
    setSelectedIds(new Set());
  };

  // Desktop header: one key always active. Click the active column to flip
  // direction; click another to start it at desc.
  const handleClosedSortToggle = (next: ClosedPositionSortBy) => {
    if (next !== closedSortBy) {
      setClosedSortBy(next);
      setClosedSortDir('desc');
    } else {
      setClosedSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    }
    resetClosedToFirstPage();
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

  // Per-card delete (mobile has no bulk-select). Confirms, soft-deletes the one
  // position, then drops it from any lingering selection.
  const handleDeletePosition = async (id: string) => {
    const record = getPositionRecordById(id);
    const confirmed = await dialog.showDialog({
      title: t('positions.deleteTitle'),
      message: t('positions.deleteMessage', { ticker: record?.ticker ?? '' }),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });

    if (!confirmed) return;

    // The closed list is server-paginated. If this is the only row left on the
    // current closed page (page > 1), deleting it would leave the user stranded
    // on an out-of-range, empty page after the refetch — so step back one page.
    const wasLastClosedRowOnPage =
      closedPage > 1 &&
      closedPositions.length === 1 &&
      closedPositions[0]?.id === id;

    try {
      await deletePositionMutation.mutateAsync(id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (wasLastClosedRowOnPage) setClosedPage((p) => Math.max(1, p - 1));
    } catch (error) {
      console.error('Error deleting position:', error);
      dialog.error(t('positions.deleteFailed'));
    }
  };

  // The dialog must see LIVE query data — its manual-price editor commits
  // while it stays open, and a stale snapshot would show the pre-commit price
  // (and swallow a re-type of the old value as "unchanged"). The click-time
  // snapshot is only the fallback for a row that left the current query page.
  const viewPosition = viewingPosition
    ? (openPositionsRaw.find((p) => p.id === viewingPosition.id) ??
      closedPositionsRaw.find((p) => p.id === viewingPosition.id) ??
      viewingPosition)
    : null;
  const viewRecord = viewingPosition
    ? (getPositionRecordById(viewingPosition.id) ?? null)
    : null;
  const viewEntryDateTime = viewRecord ? new Date(viewRecord.entryDate) : null;

  // Mobile sort menus — the card lists have no column headers. Order mirrors
  // the desktop columns; selecting reuses the same toggle handlers the headers
  // use (new key → desc, active key → flip).
  const openSortOptions: MobileSortOption<OpenPositionSortBy>[] = [
    { value: 'lastTransactionDate', label: t('positions.sortLastTransaction') },
    { value: 'entryDate', label: t('positions.sortEntryDate') },
    { value: 'totalPnl', label: t('positions.totalPnl') },
    { value: 'positionReturn', label: t('positions.performance') },
    { value: 'benchmarkDiff', label: t('positions.vsBenchmarkDelta') },
    { value: 'percentOfNav', label: t('positions.percentNAV') },
    { value: 'targetNavPercent', label: t('positions.targetPercent') },
    { value: 'positionSizeInR', label: t('positions.sizeR') },
  ];
  const closedSortOptions: MobileSortOption<ClosedPositionSortBy>[] = [
    { value: 'lastTransactionDate', label: t('positions.sortLastTransaction') },
    { value: 'entryDate', label: t('positions.sortEntryDate') },
    { value: 'realisedPnl', label: t('positions.sortRealisedPnl') },
  ];

  return (
    <div className="space-y-5">
      {/* Open / Closed segmented sub-tabs. No page title (the active nav tab
          already names the page) and no Add button (the header's "+ New"
          already covers it). On mobile the card lists have no column headers,
          so the Sort control rides at the right end of this row (desktop sorts
          via the table headers instead). */}
      <div className="flex items-center gap-3">
        <Segmented
          aria-label={t('nav.positions')}
          value={subtab}
          onChange={handleSubtabChange}
          options={[
            {
              value: 'open',
              label: t('positions.openLabel'),
              count: openQuery.isSuccess ? openPositionsRaw.length : undefined,
            },
            { value: 'closed', label: t('positions.closedLabel') },
          ]}
        />
        <div className="ml-auto md:hidden">
          {subtab === 'open' ? (
            <MobileSortControl
              options={openSortOptions}
              value={openSortBy ?? 'lastTransactionDate'}
              dir={openSortDir}
              onSelect={handleOpenSortByChange}
            />
          ) : (
            <MobileSortControl
              options={closedSortOptions}
              value={closedSortBy}
              dir={closedSortDir}
              onSelect={handleClosedSortToggle}
            />
          )}
        </div>
      </div>

      {subtab === 'open' && (
        <div className="flex flex-col gap-4">
          {/* Snapshot is desktop-only — mobile goes straight to search + cards.
              `flex` (not space-y) means the hidden snapshot reserves no gap. */}
          {!isOpenLoading && openPositionsRaw.length > 0 && (
            <div className="hidden md:block">
              <OpenPositionsSnapshot
                marketExposure={metricsQuery.data?.marketExposure ?? null}
                totalPnl={openSnapshot.totalPnl}
                unrealisedPnl={openSnapshot.unrealisedPnl}
                openCount={openSnapshot.openCount}
                winners={openSnapshot.winners}
                losers={openSnapshot.losers}
                baseCurrency={settings.currency}
                targetAllocation={openSnapshot.targetAllocation}
              />
            </div>
          )}

          {/* Mobile has no snapshot bar (by design); surface just the combined
              target tracker as a slim chip above the card list when set. */}
          {!isOpenLoading && openSnapshot.targetAllocation !== null && (
            <Card
              flush
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px] md:hidden"
            >
              <span className="font-medium text-fg-muted">
                {t('positions.targetNav')}
              </span>
              <TargetAllocationValue
                current={openSnapshot.targetAllocation.current}
                target={openSnapshot.targetAllocation.target}
                className="text-[15px] font-semibold"
              />
            </Card>
          )}

          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-muted" />
              <Input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                placeholder={t('positions.searchPlaceholder')}
                value={openSearchInput}
                onChange={(e) => handleOpenSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  // Mobile: the keyboard's "Search" key dismisses the keyboard.
                  // Open search filters live, so there is nothing else to do.
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                className="pl-10 pr-10"
              />
              {openSearchInput && (
                <button
                  onClick={handleOpenClearSearch}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            {!isOpenLoading && openPositionsRaw.length > 0 && (
              <div className="hidden shrink-0 whitespace-nowrap text-xs text-fg-muted tabular-nums sm:block">
                {t('positions.countMeta', {
                  shown: openPositions.length,
                  total: openPositionsRaw.length,
                })}
              </div>
            )}
          </div>

          {openTagOptions.length > 0 && (
            <PositionsTagFilter
              tags={openTagOptions}
              activeTagIds={openTagFilter}
              onToggle={handleToggleTagFilter}
              onClear={handleClearTagFilters}
            />
          )}

          {openQuery.isError ? (
            <ErrorState
              onRetry={() => void openQuery.refetch()}
              code={errorRefLabel(openQuery.error)}
            />
          ) : isOpenLoading ? (
            <PositionListShimmer />
          ) : openPositions.length > 0 ? (
            <>
              <Card flush className="hidden overflow-hidden md:block">
                <div className="overflow-x-auto">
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
                    sortBy={openSortBy}
                    sortDir={openSortDir}
                    onSortChange={handleOpenSortByChange}
                    onPerfCycle={handleOpenPerfCycle}
                    onNavCycle={handleOpenNavCycle}
                    deltaMode={deltaMode}
                    onToggleDeltaMode={toggleDeltaMode}
                  />
                </div>
              </Card>

              <div className="md:hidden space-y-3">
                {openPositions.map((position) => (
                  <OpenPositionCard
                    key={position.id}
                    position={position}
                    tags={tags}
                    baseCurrency={settings.currency}
                    fxRates={fxRates}
                    deltaMode={deltaMode}
                    onToggleDeltaMode={toggleDeltaMode}
                    onView={() => handleViewOpen(position)}
                    onAddTransaction={() => handleAddTransaction(position.id)}
                    onDelete={() => handleDeletePosition(position.id)}
                  />
                ))}
              </div>
            </>
          ) : openPositionsRaw.length > 0 ? (
            // Positions exist, but the active search / tag filter hides them
            // all — distinct from having no open positions at all.
            <PositionState
              variant="nomatch"
              icon={<Search className="h-6 w-6" />}
              title={t('positions.noOpenMatchTitle')}
              description={t('positions.noOpenMatchDesc')}
              actions={[
                {
                  label: t('positions.clearFilters'),
                  icon: <X className="h-4 w-4" />,
                  onClick: handleOpenClearAllFilters,
                  variant: 'ghost',
                },
              ]}
            />
          ) : (
            <PositionState
              variant="empty"
              icon={<Briefcase className="h-6 w-6" />}
              title={t('positions.noOpenPositions')}
              description={t('positions.noOpenDescription')}
              actions={openEmptyActions}
            />
          )}
        </div>
      )}

      {subtab === 'closed' && (
        <div className="space-y-4">
          {/* Mobile stacks search (row 1) over the date filter (row 2, which
              fills the width); desktop keeps them on one row with the
              Wins/Losses segment between. */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-muted" />
              <Input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                placeholder={t('positions.searchClosedPlaceholder')}
                value={closedSearchInput}
                onChange={(e) => setClosedSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  // Mobile: the keyboard's "Search" key dismisses the keyboard
                  // and flushes the debounced server search immediately.
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                    setClosedSearchQuery(closedSearchInput.trim());
                    setClosedPage(1);
                    setSelectedIds(new Set());
                  }
                }}
                className="pl-10 pr-10"
              />
              {closedSearchInput && (
                <button
                  onClick={handleClosedClearSearch}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <Segmented
              className="hidden md:inline-flex"
              value={closedFilter}
              onChange={handleClosedFilterChange}
              options={[
                { value: 'all', label: t('positions.filterAll') },
                { value: 'wins', label: t('positions.filterWins') },
                { value: 'losses', label: t('positions.filterLosses') },
              ]}
            />

            <DateRangeFilter
              className="ds-daterange--fill md:ml-auto"
              value={closedRange}
              onChange={handleClosedRangeChange}
              presets={[
                { value: 'all', label: t('positions.rangeAll') },
                { value: 'ytd', label: t('positions.rangeYtd') },
                { value: '7d', label: t('positions.range7d') },
                { value: '30d', label: t('positions.range30d') },
                { value: '1y', label: t('positions.range1y') },
              ]}
              labels={{
                custom: t('positions.rangeCustom'),
                customTitle: t('positions.rangeCustomTitle'),
                fromPlaceholder: t('common.startDate'),
                toPlaceholder: t('common.endDate'),
                clear: t('common.clear'),
                apply: t('common.apply'),
              }}
            />
          </div>

          {/* All of the user's tags: this tab only holds one server page, so it
              cannot tell which tags appear on closed positions. */}
          {tags.length > 0 && (
            <PositionsTagFilter
              tags={tags}
              activeTagIds={closedTagFilter}
              onToggle={handleToggleClosedTagFilter}
              onClear={handleClearClosedTagFilters}
            />
          )}

          {closedQuery.isError ? (
            <ErrorState
              onRetry={() => void closedQuery.refetch()}
              code={errorRefLabel(closedQuery.error)}
            />
          ) : isClosedLoading ? (
            <PositionListShimmer />
          ) : closedPositions.length > 0 ? (
            <>
              <Card flush className="hidden overflow-hidden md:block">
                <div className="overflow-x-auto">
                  <ClosedPositionTable
                    positions={closedPositions}
                    tags={tags}
                    baseCurrency={settings.currency}
                    fxRates={fxRates}
                    rValue={closedRValue}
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
                    onSortChange={handleClosedSortToggle}
                  />
                </div>
              </Card>

              <div className="md:hidden space-y-3">
                {closedPositions.map((position) => (
                  <ClosedPositionCard
                    key={position.id}
                    position={position}
                    tags={tags}
                    baseCurrency={settings.currency}
                    fxRates={fxRates}
                    rValue={closedRValue}
                    onView={() => handleViewClosed(position)}
                    onAddTransaction={() => handleAddTransaction(position.id)}
                    onDelete={() => handleDeletePosition(position.id)}
                  />
                ))}
              </div>

              {closedTotalItems > 0 && (
                <DataPagination
                  currentPage={closedPage}
                  totalPages={closedTotalPages}
                  totalItems={closedTotalItems}
                  pageSize={closedPageSize}
                  onPageChange={handleClosedPageChange}
                  onPageSizeChange={handleClosedPageSizeChange}
                  isLoading={closedQuery.isFetching}
                />
              )}
            </>
          ) : closedHasFilters ? (
            // Filters are active but the server returned nothing — distinct from
            // having no closed positions at all.
            <PositionState
              variant="nomatch"
              icon={<Search className="h-6 w-6" />}
              title={t('positions.noClosedMatchTitle')}
              description={t('positions.noClosedMatchDesc')}
              actions={[
                {
                  label: t('positions.clearFilters'),
                  icon: <X className="h-4 w-4" />,
                  onClick: handleClosedClearAllFilters,
                  variant: 'ghost',
                },
              ]}
            />
          ) : (
            // No CTA: it's natural for a new user or a long-term holder to have
            // no closed positions, so we don't nudge them to "close" anything.
            <PositionState
              variant="empty"
              icon={<Inbox className="h-6 w-6" />}
              title={t('positions.noClosedPositions')}
              description={t('positions.noClosedDescription')}
            />
          )}
        </div>
      )}

      {/* Market prices are delayed for everyone (no real-time feed) — the badge
          is always shown now that subscription tiers are gone (ADR-44). */}
      <div className="flex justify-end">
        <Badge variant="secondary" className="gap-1 text-xs font-normal">
          <Clock className="h-3 w-3" />
          {t('marketData.delayedPrices')}
        </Badge>
      </div>

      <PositionDetailDialog
        isOpen={isDetailDialogOpen}
        onOpenChange={setIsDetailDialogOpen}
        position={viewPosition}
        positionRecord={viewRecord}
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
