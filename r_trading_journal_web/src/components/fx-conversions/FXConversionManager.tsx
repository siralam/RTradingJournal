import { useState, useEffect } from 'react'
import { FXConversion, Tag } from '../../types'
import { useFXConversionsPaginated, useDeleteFXConversion, useBulkDeleteFXConversions } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { Plus, Repeat } from 'lucide-react'
import { EmptyState } from '../EmptyState'
import { DataPagination } from '../DataPagination'
import { FXConversionFormDialog } from './FXConversionFormDialog'
import { FXConversionTable } from './FXConversionTable'
import { FXConversionCard } from './FXConversionCard'
import { RecurringFXConversionManager } from './RecurringFXConversionManager'
import { BulkActionBar } from '../BulkActionBar'

interface FXConversionManagerProps {
  fxConversions: FXConversion[]
  tags: Tag[]
  currency: string
  openAddDialog?: boolean
  onAddDialogClose?: () => void
  isLoading?: boolean
}

export function FXConversionManager({ 
  fxConversions, 
  tags,
  currency,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false
}: FXConversionManagerProps) {
  const dialog = useDialog()
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingFXConversion, setEditingFXConversion] = useState<FXConversion | null>(null)
  
  const deleteMutation = useDeleteFXConversion()
  const bulkDeleteMutation = useBulkDeleteFXConversions()
  
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize] = useState(50)

  const paginatedQuery = useFXConversionsPaginated(currentPage, pageSize, !isLoading)
  const paginatedFXConversions = paginatedQuery.data?.data ?? []
  const totalItems = paginatedQuery.data?.pagination.totalItems ?? 0
  const totalPages = paginatedQuery.data?.pagination.totalPages ?? 0
  const isPaginationLoading = paginatedQuery.isLoading || paginatedQuery.isFetching
  
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  
  useEffect(() => {
    if (openAddDialog) {
      setEditingFXConversion(null)
      setIsDialogOpen(true)
    }
  }, [openAddDialog])
  
  useEffect(() => {
    if (!isDialogOpen && onAddDialogClose) {
      onAddDialogClose()
    }
  }, [isDialogOpen, onAddDialogClose])

  const handleOpenDialog = (fxConversion?: FXConversion) => {
    setEditingFXConversion(fxConversion || null)
    setIsDialogOpen(true)
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete FX Conversion',
      message: 'Are you sure you want to delete this FX conversion? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteMutation.mutateAsync(id)
    } catch (error) {
      console.error('Error deleting FX conversion:', error)
      dialog.error('Failed to delete FX conversion. Please try again.')
    }
  }

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Delete FX Conversions',
      message: 'Are you sure you want to delete the selected FX conversions? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await bulkDeleteMutation.mutateAsync(Array.from(selectedIds))
      setSelectedIds(new Set())
    } catch (error) {
      console.error('Error deleting FX conversions:', error)
      dialog.error('Failed to delete FX conversions. Please try again.')
    }
  }

  const handleToggleSelect = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds(prev => new Set([...prev, id]))
    } else {
      setSelectedIds(prev => new Set([...prev].filter(i => i !== id)))
    }
  }

  return (
    <div className="space-y-4 md:space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle className="text-xl md:text-2xl">FX Conversions</CardTitle>
            <CardDescription className="hidden md:block">Track foreign exchange transactions</CardDescription>
          </div>
          <Button onClick={() => handleOpenDialog()} className="bg-primary hover:bg-primary/90 hidden md:flex">
            <Plus className="w-4 h-4 mr-2" />
            Add FX Conversion
          </Button>
        </CardHeader>
        <CardContent>
          {isPaginationLoading ? (
            <div className="flex justify-center items-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            </div>
          ) : paginatedFXConversions.length > 0 ? (
            <>
              <FXConversionTable
                fxConversions={paginatedFXConversions}
                tags={tags}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                selectAllChecked={selectedIds.size > 0}
                selectAllIndeterminate={selectedIds.size > 0 && selectedIds.size < paginatedFXConversions.length}
                onSelectAllChange={(checked) => {
                  if (checked) {
                    setSelectedIds(new Set(paginatedFXConversions.map(fx => fx.id)))
                  } else {
                    setSelectedIds(new Set())
                  }
                }}
                onEdit={handleOpenDialog}
                onDelete={handleDelete}
              />
              
              <div className="md:hidden space-y-3">
                {paginatedFXConversions.map((fxConversion) => (
                  <FXConversionCard
                    key={fxConversion.id}
                    fxConversion={fxConversion}
                    tags={tags}
                    onEdit={() => handleOpenDialog(fxConversion)}
                    onDelete={() => handleDelete(fxConversion.id)}
                  />
                ))}
              </div>
            </>
          ) : (
            <EmptyState
              icon={Repeat}
              title="No FX conversions recorded yet"
              description="Record foreign exchange transactions to track currency conversions and transaction costs"
            />
          )}
        </CardContent>
      </Card>

      <RecurringFXConversionManager 
        tags={tags}
        currency={currency}
      />
      
      {paginatedFXConversions.length > 0 && (
        <DataPagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          isLoading={isPaginationLoading}
        />
      )}

      <FXConversionFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingFXConversion={editingFXConversion}
        tags={tags}
        currency={currency}
        onAddSuccess={() => setCurrentPage(1)}
      />

      <BulkActionBar
        selectedCount={selectedIds.size}
        itemLabel="FX conversion"
        onClear={() => setSelectedIds(new Set())}
        onDelete={handleBulkDelete}
        isDeleting={bulkDeleteMutation.isPending}
      />
    </div>
  )
}
