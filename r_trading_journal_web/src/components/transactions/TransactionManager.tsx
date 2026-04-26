import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Transaction, Tag, Position } from '../../types';
import {
  useTransactionsPaginated,
  useDeleteTransaction,
  useBulkDeleteTransactions,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Plus, ArrowLeftRight, Search, X } from 'lucide-react';
import { TransactionCard } from '../TransactionCard';
import { TransactionListShimmer } from '../LoadingShimmers';
import { EmptyState } from '../EmptyState';
import { DataPagination } from '../DataPagination';
import { TransactionFormDialog } from './TransactionFormDialog';
import { TransactionTable } from './TransactionTable';
import { TransactionBulkActions } from './TransactionBulkActions';

interface TransactionManagerProps {
  transactions: Transaction[];
  positions: Position[];
  tags: Tag[];
  currency: string;
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
  isLoading?: boolean;
}

export function TransactionManager({
  transactions: _transactions,
  positions,
  tags,
  currency,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false,
}: TransactionManagerProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] =
    useState<Transaction | null>(null);

  const deleteMutation = useDeleteTransaction();
  const bulkDeleteMutation = useBulkDeleteTransactions();

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(50);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const paginatedQuery = useTransactionsPaginated(
    currentPage,
    pageSize,
    searchQuery || undefined,
    !isLoading,
  );
  const paginatedTransactions = paginatedQuery.data?.data ?? [];
  const totalItems = paginatedQuery.data?.pagination.totalItems ?? 0;
  const totalPages = paginatedQuery.data?.pagination.totalPages ?? 0;
  const isPaginationLoading =
    paginatedQuery.isLoading || paginatedQuery.isFetching;

  const handleOpenDialog = (transaction?: Transaction) => {
    setEditingTransaction(transaction || null);
    setIsDialogOpen(true);
  };

  useEffect(() => {
    if (openAddDialog) handleOpenDialog();
  }, [openAddDialog]);

  useEffect(() => {
    if (!isDialogOpen && onAddDialogClose) onAddDialogClose();
  }, [isDialogOpen, onAddDialogClose]);

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: t('transactions.deleteTitle'),
      message: t('transactions.deleteMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });

    if (!confirmed) return;

    try {
      await deleteMutation.mutateAsync(id);
    } catch (error) {
      console.error('Error deleting transaction:', error);
      dialog.error(t('transactions.deleteFailed'));
    }
  };

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: t('transactions.bulkDeleteTitle'),
      message: t('transactions.bulkDeleteMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });

    if (!confirmed) return;

    try {
      await bulkDeleteMutation.mutateAsync(Array.from(selectedIds));
      setSelectedIds(new Set());
    } catch (error) {
      console.error('Error deleting transactions:', error);
      dialog.error(t('transactions.bulkDeleteFailed'));
    }
  };

  const handleSearch = () => {
    setSearchQuery(searchInput.trim());
    setCurrentPage(1);
  };
  const handleClearSearch = () => {
    setSearchInput('');
    setSearchQuery('');
    setCurrentPage(1);
  };

  const handleToggleSelect = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => new Set([...prev, id]));
    } else {
      setSelectedIds((prev) => new Set([...prev].filter((i) => i !== id)));
    }
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <TransactionFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        positions={positions}
        tags={tags}
        editingTransaction={editingTransaction}
        onAddSuccess={() => setCurrentPage(1)}
      />

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <CardTitle>
              {t('transactions.historyTitle', { count: totalItems })}
            </CardTitle>
            <Button
              onClick={() => handleOpenDialog()}
              className="bg-primary hover:bg-primary/90"
            >
              <Plus className="w-4 h-4 mr-1 md:mr-2" />
              {t('actions.addTransaction')}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                type="text"
                placeholder={t('transactions.searchPlaceholder')}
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
            <Button onClick={handleSearch} disabled={isPaginationLoading}>
              {t('common.search')}
            </Button>
          </div>

          {searchQuery && (
            <div className="mb-4 text-sm text-gray-600">
              {t('common.showingResultsFor')}{' '}
              <span className="font-medium">"{searchQuery}"</span>
            </div>
          )}

          {isLoading || isPaginationLoading ? (
            <TransactionListShimmer />
          ) : paginatedTransactions.length > 0 ? (
            <>
              <TransactionTable
                transactions={paginatedTransactions}
                positions={positions}
                tags={tags}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                selectAllChecked={selectedIds.size > 0}
                selectAllIndeterminate={
                  selectedIds.size > 0 &&
                  selectedIds.size < paginatedTransactions.length
                }
                onSelectAllChange={(checked) => {
                  if (checked) {
                    setSelectedIds(
                      new Set(paginatedTransactions.map((txn) => txn.id)),
                    );
                  } else {
                    setSelectedIds(new Set());
                  }
                }}
                onEdit={handleOpenDialog}
                onDelete={handleDelete}
              />

              <div className="md:hidden space-y-3">
                {paginatedTransactions.map((txn) => {
                  const position = positions.find(
                    (p) => p.ticker === txn.ticker,
                  );
                  return (
                    <TransactionCard
                      key={txn.id}
                      transaction={txn}
                      position={position}
                      tags={tags}
                      currency={currency}
                      onEdit={() => handleOpenDialog(txn)}
                      onDelete={() => handleDelete(txn.id)}
                    />
                  );
                })}
              </div>
            </>
          ) : (
            <EmptyState
              icon={ArrowLeftRight}
              title={t('transactions.noTransactions')}
              description={t('transactions.noTransactionsDescription')}
            />
          )}
        </CardContent>
      </Card>

      {paginatedTransactions.length > 0 && (
        <DataPagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          isLoading={isPaginationLoading}
        />
      )}

      <TransactionBulkActions
        selectedCount={selectedIds.size}
        onClear={() => setSelectedIds(new Set())}
        onDelete={handleBulkDelete}
        isDeleting={bulkDeleteMutation.isPending}
      />
    </div>
  );
}
