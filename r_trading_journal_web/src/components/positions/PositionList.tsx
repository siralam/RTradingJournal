import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ClosedPosition,
  OpenPosition,
  Position,
  PositionMetadata,
  PositionRecord,
} from '../../types';
import { Decimal } from '../../utils/decimal';
import {
  useBulkDeletePositions,
  useDeletePosition,
  useOpenPositions,
  useClosedPositions,
  useTags,
  useUserSettings,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { Plus, TrendingUp, TrendingDown, Search, X, Clock } from 'lucide-react';
import { Badge } from '../ui/badge';
import { PositionCard } from '../PositionCard';
import { PositionListShimmer } from '../LoadingShimmers';
import { EmptyState } from '../EmptyState';
import { PositionTable } from './PositionTable';
import { PositionDetailDialog } from './PositionDetailDialog';
import { AddPositionDialog } from './AddPositionDialog';
import { EditPositionDialog } from './EditPositionDialog';
import { PositionBulkActions } from './PositionBulkActions';
import { TransactionFormDialog } from '../transactions/TransactionFormDialog';

const MATERIAL_TAB_TRIGGER =
  'rounded-none border-0 border-b-2 border-transparent bg-transparent shadow-none px-4 py-2 h-auto text-muted-foreground hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:border-primary data-[state=active]:text-foreground data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent dark:data-[state=active]:border-primary';

const ZERO = new Decimal(0);

const DEFAULT_SETTINGS = {
  currency: 'USD',
  rPercentage: new Decimal('1.0'),
  subscriptionTier: 'FREE' as const,
};

interface PositionListProps {
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
}

/**
 * Adapt a ClosedPosition (lean shape from `GET /positions/closed`) into the
 * legacy enriched `Position` shape so existing dialogs / table rows can
 * render closed rows without a parallel component tree. Live-data fields
 * are zero / null because they are not meaningful for a closed position.
 *
 * Step D3 will replace this with a dedicated lean closed-list UI.
 */
function closedToPosition(c: ClosedPosition): OpenPosition {
  return {
    ...c,
    quantity: ZERO,
    initialEntry: null,
    avgEntry: ZERO,
    currentPrice: null,
    marketValue: ZERO,
    marketValueInBase: ZERO,
    totalPnl: c.realisedPnl,
    unrealisedPnl: ZERO,
    realisedPnl: c.realisedPnl,
    percentOfNav: ZERO,
    riskInR: null,
    positionSizeInR: null,
    isOpen: false,
  };
}

export function PositionList({
  openAddDialog = false,
  onAddDialogClose,
}: PositionListProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const bulkDeletePositionsMutation = useBulkDeletePositions();
  const deletePositionMutation = useDeletePosition();

  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);
  const openQuery = useOpenPositions(true);
  // Closed list defaults to lastTransactionDate desc — sort UI + proper
  // pagination land in D3. Pageize set to the backend cap (200) as a
  // stop-gap so power users with >50 closed positions can at least see them
  // until the dedicated UI ships.
  const closedQuery = useClosedPositions(
    'lastTransactionDate',
    'desc',
    1,
    200,
    true,
  );

  const tags = tagsQuery.data ?? [];
  const settings = settingsQuery.data ?? DEFAULT_SETTINGS;
  const openPositionsRaw = openQuery.data ?? [];
  const closedPositionsRaw = closedQuery.data?.data ?? [];

  const isLoading =
    openQuery.isLoading || closedQuery.isLoading || tagsQuery.isLoading;

  const closedAsPositions = useMemo(
    () => closedPositionsRaw.map(closedToPosition),
    [closedPositionsRaw],
  );

  // Lookup tables keyed by position **id** — never ticker. A user can hold
  // multiple positions on the same ticker (long-term + swing, or a closed
  // AAPL alongside a fresh re-buy); ticker-keyed maps would silently
  // collapse those rows and leak each other's metadata, and bulk-delete
  // would dispatch the wrong id.
  const positionRecordsById = useMemo(() => {
    const out: Record<string, PositionRecord> = {};
    for (const p of openPositionsRaw) out[p.id] = p;
    for (const p of closedPositionsRaw) out[p.id] = p;
    return out;
  }, [openPositionsRaw, closedPositionsRaw]);

  // PositionTable / dialogs still consume `PositionMetadata` keyed by
  // ticker (legacy shape). Step D3+ will rewire those consumers to receive
  // metadata directly off `position`. For now we rebuild the map keyed by
  // ticker, but with the caveat that same-ticker rows take last-wins —
  // the actual position record + id resolution happens via
  // `positionRecordsById` above, which is correct.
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

  const [editingPosition, setEditingPosition] = useState<Position | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);

  const [viewingPosition, setViewingPosition] = useState<Position | null>(null);
  const [isDetailDialogOpen, setIsDetailDialogOpen] = useState(false);

  const [addTxnTicker, setAddTxnTicker] = useState<string | null>(null);
  const [isAddTxnDialogOpen, setIsAddTxnDialogOpen] = useState(false);

  const handleAddTransaction = (ticker: string) => {
    setAddTxnTicker(ticker);
    setIsAddTxnDialogOpen(true);
  };

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (openAddDialog) setIsAddDialogOpen(true);
  }, [openAddDialog]);

  useEffect(() => {
    if (!isAddDialogOpen && onAddDialogClose) onAddDialogClose();
  }, [isAddDialogOpen, onAddDialogClose]);

  const getPositionRecordById = (id: string) => positionRecordsById[id];

  const filterPositions = (positionList: Position[]) => {
    if (!searchQuery) return positionList;
    const query = searchQuery.toLowerCase();
    return positionList.filter((position) => {
      if (position.ticker.toLowerCase().includes(query)) return true;
      if (position.assetType.toLowerCase().includes(query)) return true;
      const remarks = position.remarks ?? '';
      if (remarks.toLowerCase().includes(query)) return true;
      return false;
    });
  };

  // Open list: client-side sort by entryDate desc (most recent first).
  // Bounded list — server sort would be premature.
  const sortByEntryDateDesc = (list: Position[]) =>
    [...list].sort(
      (a, b) =>
        new Date(b.entryDate).getTime() - new Date(a.entryDate).getTime(),
    );

  const handleSearch = () => setSearchQuery(searchInput.trim());
  const handleClearSearch = () => {
    setSearchInput('');
    setSearchQuery('');
  };

  const openPositions = sortByEntryDateDesc(filterPositions(openPositionsRaw));
  // Closed list comes already sorted from the server. Search filter is
  // client-side over the current page only — full-text search on closed
  // is a future enhancement (TODO).
  const closedPositions = filterPositions(closedAsPositions);

  const handleViewPosition = (position: Position) => {
    setViewingPosition(position);
    setIsDetailDialogOpen(true);
  };

  const handleEditFromDetail = () => {
    if (!viewingPosition) return;
    setIsDetailDialogOpen(false);
    setEditingPosition(viewingPosition);
    setIsEditDialogOpen(true);
  };

  const handleDeleteFromDetail = async () => {
    if (!viewingPosition) return;

    const record = getPositionRecordById(viewingPosition.id);
    if (!record) {
      dialog.error(t('positions.notFoundError'));
      return;
    }

    // Transaction count was previously shown in the confirmation message
    // but required fetching the user's full transaction history just for
    // a number. Dropped per CLAUDE.md scalability convention; the message
    // is now generic ("delete this position and all its transactions").
    const confirmed = await dialog.showDialog({
      title: t('positions.deleteTitle'),
      message: t('positions.deleteMessage', {
        ticker: viewingPosition.ticker,
      }),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });

    if (!confirmed) return;

    try {
      await deletePositionMutation.mutateAsync(record.id);
      setIsDetailDialogOpen(false);
      setViewingPosition(null);
    } catch (error) {
      console.error('Error deleting position:', error);
      dialog.error(t('positions.deleteFailed'));
    }
  };

  const handleToggleSelect = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => new Set([...prev, id]));
    } else {
      setSelectedIds(
        (prev) => new Set([...prev].filter((x) => x !== id)),
      );
    }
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

  const editMetadata: PositionMetadata = editingPosition
    ? (positionMetadataByTicker[editingPosition.ticker] ?? {})
    : {};
  const editRecord = editingPosition
    ? getPositionRecordById(editingPosition.id)
    : undefined;
  const editEntryDateTime = editRecord ? new Date(editRecord.entryDate) : null;

  const viewMetadata: PositionMetadata = viewingPosition
    ? (positionMetadataByTicker[viewingPosition.ticker] ?? {})
    : {};
  const viewRecord = viewingPosition
    ? (getPositionRecordById(viewingPosition.id) ?? null)
    : null;
  const viewEntryDateTime = viewRecord
    ? new Date(viewRecord.entryDate)
    : null;

  return (
    <div className="space-y-4 md:space-y-6">
      <Tabs defaultValue="open">
        <TabsList className="bg-transparent p-0 h-auto rounded-none w-fit justify-start gap-0 border-0">
          <TabsTrigger value="open" className={MATERIAL_TAB_TRIGGER}>
            {t('positions.openCount', { count: openPositions.length })}
          </TabsTrigger>
          <TabsTrigger value="closed" className={MATERIAL_TAB_TRIGGER}>
            {t('positions.closedCount', {
              count: closedQuery.data?.pagination.totalItems ?? 0,
            })}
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
                <Button
                  onClick={() => setIsAddDialogOpen(true)}
                  className="bg-primary hover:bg-primary/90 shrink-0"
                >
                  <Plus className="w-4 h-4 mr-1 md:mr-2" />
                  {t('actions.addPosition')}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex gap-2 mb-4">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <Input
                    type="text"
                    placeholder={t('positions.searchPlaceholder')}
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyPress={(e) => e.key === 'Enter' && handleSearch()}
                    className="pl-10 pr-10"
                  />
                  {searchInput && (
                    <button
                      onClick={handleClearSearch}
                      className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <Button onClick={handleSearch}>{t('common.search')}</Button>
              </div>

              {searchQuery && (
                <div className="mb-4 text-sm text-gray-600">
                  {t('common.showingResultsFor')}{' '}
                  <span className="font-medium">"{searchQuery}"</span>
                </div>
              )}

              {isLoading ? (
                <PositionListShimmer />
              ) : openPositions.length > 0 ? (
                <>
                  <PositionTable
                    positions={openPositions}
                    tags={tags}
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
                    onView={handleViewPosition}
                    onAddTransaction={handleAddTransaction}
                    positionMetadata={positionMetadataByTicker}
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
                        entryDate={new Date(position.entryDate)}
                        onView={() => handleViewPosition(position)}
                        onAddTransaction={() =>
                          handleAddTransaction(position.ticker)
                        }
                      />
                    ))}
                  </div>
                </>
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
                <Button
                  onClick={() => setIsAddDialogOpen(true)}
                  className="bg-primary hover:bg-primary/90 shrink-0"
                >
                  <Plus className="w-4 h-4 mr-1 md:mr-2" />
                  {t('actions.addPosition')}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <PositionListShimmer />
              ) : closedPositions.length > 0 ? (
                <>
                  <PositionTable
                    positions={closedPositions}
                    tags={tags}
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
                    onView={handleViewPosition}
                    onAddTransaction={handleAddTransaction}
                    positionMetadata={positionMetadataByTicker}
                  />

                  <div className="md:hidden space-y-3">
                    {closedPositions.map((position) => (
                      <PositionCard
                        key={position.id}
                        position={position}
                        tags={tags}
                        currency={settings.currency}
                        positionCurrency={
                          positionMetadataByTicker[position.ticker]?.currency
                        }
                        entryDate={new Date(position.entryDate)}
                        onView={() => handleViewPosition(position)}
                        onAddTransaction={() =>
                          handleAddTransaction(position.ticker)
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
        currency={settings.currency}
        entryDateTime={viewEntryDateTime}
        onEdit={handleEditFromDetail}
        onDelete={handleDeleteFromDetail}
        isDeleting={deletePositionMutation.isPending}
      />

      <EditPositionDialog
        position={editingPosition}
        isOpen={isEditDialogOpen}
        onOpenChange={setIsEditDialogOpen}
        tags={tags}
        rPercentage={settings.rPercentage}
        positionRecordId={editRecord?.id}
        metadata={editMetadata}
        transactionCount={0}
        entryDateTime={editEntryDateTime}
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
        // Closed positions also need to be selectable so the user can log a
        // late-arriving DIVIDEND or correction against a closed row.
        positions={[...openPositionsRaw, ...closedAsPositions]}
        tags={tags}
        editingTransaction={null}
        defaultPositionTicker={addTxnTicker}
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
