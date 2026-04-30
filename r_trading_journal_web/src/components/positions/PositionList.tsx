import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Position,
  PositionMetadata,
  PositionRecord,
  Tag,
  Transaction,
} from '../../types';
import { Decimal } from '../../utils/decimal';
import { useBulkDeletePositions, useDeletePosition } from '../../hooks';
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

interface PositionListProps {
  positions: Position[];
  tags: Tag[];
  currency: string;
  rPercentage: Decimal;
  nav: Decimal;
  positionRecords: PositionRecord[];
  positionMetadata: Record<string, PositionMetadata>;
  transactions: Transaction[];
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
  isLoading?: boolean;
  subscriptionTier?: string;
}

export function PositionList({
  positions,
  tags,
  currency,
  rPercentage,
  nav: _nav,
  positionRecords,
  positionMetadata,
  transactions,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false,
  subscriptionTier = 'FREE',
}: PositionListProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const bulkDeletePositionsMutation = useBulkDeletePositions();
  const deletePositionMutation = useDeletePosition();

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

  const getPositionRecord = (ticker: string) =>
    positionRecords.find((p) => p.ticker === ticker);

  const getEntryDateTime = (ticker: string): Date | null => {
    const metadata = positionMetadata[ticker];
    if (metadata?.entryDateTime) return new Date(metadata.entryDateTime);

    const firstBuy = transactions
      .filter((t) => t.type === 'BUY' && t.ticker === ticker)
      .sort(
        (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
      )[0];

    return firstBuy ? new Date(firstBuy.date) : null;
  };

  const filterPositions = (positionList: Position[]) => {
    if (!searchQuery) return positionList;
    const query = searchQuery.toLowerCase();
    return positionList.filter((position) => {
      if (position.ticker.toLowerCase().includes(query)) return true;
      if (position.assetType.toLowerCase().includes(query)) return true;
      const metadata = positionMetadata[position.ticker];
      if (metadata?.remarks && metadata.remarks.toLowerCase().includes(query))
        return true;
      return false;
    });
  };

  const sortPositionsByLatest = (positionList: Position[]) => {
    return [...positionList].sort((a, b) => {
      const aDate = getEntryDateTime(a.ticker);
      const bDate = getEntryDateTime(b.ticker);
      if (aDate && bDate) {
        const diff = bDate.getTime() - aDate.getTime();
        if (diff !== 0) return diff;
      } else if (!aDate && bDate) {
        return 1;
      } else if (aDate && !bDate) {
        return -1;
      }
      return (
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    });
  };

  const handleSearch = () => setSearchQuery(searchInput.trim());
  const handleClearSearch = () => {
    setSearchInput('');
    setSearchQuery('');
  };

  const filteredPositions = filterPositions(positions);
  const sortedPositions = sortPositionsByLatest(filteredPositions);
  const openPositions = sortedPositions.filter((p) => p.isOpen);
  const closedPositions = sortedPositions.filter((p) => !p.isOpen);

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

    const record = getPositionRecord(viewingPosition.ticker);
    if (!record) {
      dialog.error(t('positions.notFoundError'));
      return;
    }

    const txnCount = transactions.filter(
      (t) => t.ticker === viewingPosition.ticker,
    ).length;

    const confirmed = await dialog.showDialog({
      title: t('positions.deleteTitle'),
      message: t('positions.deleteMessage', {
        ticker: viewingPosition.ticker,
        count: txnCount,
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

  const handleToggleSelect = (ticker: string, checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => new Set([...prev, ticker]));
    } else {
      setSelectedIds(
        (prev) => new Set([...prev].filter((id) => id !== ticker)),
      );
    }
  };

  const handleBulkDelete = async () => {
    const tickers = Array.from(selectedIds);
    const positionIds = tickers
      .map((ticker) => getPositionRecord(ticker)?.id)
      .filter((id): id is string => id !== undefined);

    if (positionIds.length === 0) {
      dialog.error(t('positions.noPositionsToDelete'));
      return;
    }

    const totalTransactions = tickers.reduce((sum, ticker) => {
      return sum + transactions.filter((t) => t.ticker === ticker).length;
    }, 0);

    const confirmed = await dialog.showDialog({
      title: t('positions.bulkDeleteTitle'),
      message: t('positions.bulkDeleteMessage', {
        count: tickers.length,
        transactionCount: totalTransactions,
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
    ? (positionMetadata[editingPosition.ticker] ?? {})
    : {};
  const editRecordId = editingPosition
    ? getPositionRecord(editingPosition.ticker)?.id
    : undefined;
  const editTransactionCount = editingPosition
    ? transactions.filter((t) => t.ticker === editingPosition.ticker).length
    : 0;
  const editEntryDateTime = editingPosition
    ? getEntryDateTime(editingPosition.ticker)
    : null;

  const viewMetadata: PositionMetadata = viewingPosition
    ? (positionMetadata[viewingPosition.ticker] ?? {})
    : {};
  const viewRecord = viewingPosition
    ? (getPositionRecord(viewingPosition.ticker) ?? null)
    : null;
  const viewTransactionCount = viewingPosition
    ? transactions.filter((t) => t.ticker === viewingPosition.ticker).length
    : 0;
  const viewEntryDateTime = viewingPosition
    ? getEntryDateTime(viewingPosition.ticker)
    : null;

  return (
    <div className="space-y-4 md:space-y-6">
      <Tabs defaultValue="open">
        <TabsList className="bg-transparent p-0 h-auto rounded-none w-fit justify-start gap-0 border-0">
          <TabsTrigger value="open" className={MATERIAL_TAB_TRIGGER}>
            {t('positions.openCount', { count: openPositions.length })}
          </TabsTrigger>
          <TabsTrigger value="closed" className={MATERIAL_TAB_TRIGGER}>
            {t('positions.closedCount', { count: closedPositions.length })}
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
                    selectAllChecked={selectedIds.size > 0}
                    onSelectAllChange={(checked) => {
                      if (checked) {
                        setSelectedIds(
                          new Set(openPositions.map((p) => p.ticker)),
                        );
                      } else {
                        setSelectedIds(new Set());
                      }
                    }}
                    onView={handleViewPosition}
                    onAddTransaction={handleAddTransaction}
                    getEntryDateTime={getEntryDateTime}
                    positionMetadata={positionMetadata}
                  />

                  <div className="md:hidden space-y-3">
                    {openPositions.map((position) => (
                      <PositionCard
                        key={position.ticker}
                        position={position}
                        tags={tags}
                        currency={currency}
                        positionCurrency={
                          positionMetadata[position.ticker]?.currency
                        }
                        entryDate={getEntryDateTime(position.ticker)}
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
                      selectedIds.size > 0 &&
                      closedPositions.every((p) => selectedIds.has(p.ticker))
                    }
                    selectAllIndeterminate={
                      selectedIds.size > 0 &&
                      !closedPositions.every((p) => selectedIds.has(p.ticker))
                    }
                    onSelectAllChange={(checked) => {
                      if (checked) {
                        setSelectedIds(
                          new Set([
                            ...selectedIds,
                            ...closedPositions.map((p) => p.ticker),
                          ]),
                        );
                      } else {
                        setSelectedIds(
                          new Set(
                            [...selectedIds].filter(
                              (id) =>
                                !closedPositions.find((p) => p.ticker === id),
                            ),
                          ),
                        );
                      }
                    }}
                    onView={handleViewPosition}
                    onAddTransaction={handleAddTransaction}
                    getEntryDateTime={getEntryDateTime}
                    positionMetadata={positionMetadata}
                  />

                  <div className="md:hidden space-y-3">
                    {closedPositions.map((position) => (
                      <PositionCard
                        key={position.ticker}
                        position={position}
                        tags={tags}
                        currency={currency}
                        positionCurrency={
                          positionMetadata[position.ticker]?.currency
                        }
                        entryDate={getEntryDateTime(position.ticker)}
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

      {subscriptionTier === 'FREE' && (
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
        currency={currency}
        entryDateTime={viewEntryDateTime}
        transactionCount={viewTransactionCount}
        onEdit={handleEditFromDetail}
        onDelete={handleDeleteFromDetail}
        isDeleting={deletePositionMutation.isPending}
      />

      <EditPositionDialog
        position={editingPosition}
        isOpen={isEditDialogOpen}
        onOpenChange={setIsEditDialogOpen}
        tags={tags}
        rPercentage={rPercentage}
        positionRecordId={editRecordId}
        metadata={editMetadata}
        transactionCount={editTransactionCount}
        entryDateTime={editEntryDateTime}
      />

      <AddPositionDialog
        isOpen={isAddDialogOpen}
        onOpenChange={setIsAddDialogOpen}
        tags={tags}
        currency={currency}
        rPercentage={rPercentage}
      />

      <TransactionFormDialog
        isOpen={isAddTxnDialogOpen}
        onOpenChange={setIsAddTxnDialogOpen}
        positions={positions}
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
