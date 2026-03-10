import { useState } from 'react'
import { Tag } from '../../types'
import { useRecurringFXConversions, useUpdateRecurringFXConversion, useDeleteRecurringFXConversion } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { Plus, Pencil, Trash2, Repeat, ArrowRightLeft } from 'lucide-react'
import { formatNumberClean } from '../../utils/calculations'
import { format } from 'date-fns'
import { Badge } from '../ui/badge'
import { Switch } from '../ui/switch'
import { Skeleton } from '../ui/skeleton'
import { RecurringFXConversionFormDialog } from './RecurringFXConversionFormDialog'

interface RecurringFXConversionManagerProps {
  tags: Tag[]
  currency: string
}

export function RecurringFXConversionManager({ 
  tags,
  currency
}: RecurringFXConversionManagerProps) {
  const dialog = useDialog()
  const recurringQuery = useRecurringFXConversions()
  const updateMutation = useUpdateRecurringFXConversion()
  const deleteMutation = useDeleteRecurringFXConversion()
  const recurringFXConversions = recurringQuery.data ?? []
  const isLoading = recurringQuery.isLoading
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingRecurring, setEditingRecurring] = useState<any | null>(null)

  const handleOpenDialog = (recurring?: any) => {
    setEditingRecurring(recurring || null)
    setIsDialogOpen(true)
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Recurring FX Conversion',
      message: 'Are you sure you want to delete this recurring FX conversion? Future generated FX conversions will be removed.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteMutation.mutateAsync(id)
    } catch (error) {
      console.error('Error deleting recurring FX conversion:', error)
      dialog.error('Failed to delete recurring FX conversion. Please try again.')
    }
  }

  const handleToggleActive = async (recurring: any) => {
    try {
      await updateMutation.mutateAsync({
        id: recurring.id,
        data: { ...recurring, isActive: !recurring.isActive }
      })
    } catch (error) {
      console.error('Error toggling recurring FX conversion:', error)
      dialog.error('Failed to update recurring FX conversion. Please try again.')
    }
  }

  const getFrequencyText = (recurring: any) => {
    const intervalText = recurring.interval > 1 ? `${recurring.interval} ` : ''
    const frequencyMap: Record<string, string> = {
      DAILY: 'day(s)',
      WEEKLY: 'week(s)',
      MONTHLY: 'month(s)',
      YEARLY: 'year(s)'
    }
    return `Every ${intervalText}${frequencyMap[recurring.frequency]}`
  }

  const getEndText = (recurring: any) => {
    if (recurring.endType === 'NEVER') return 'Never ends'
    if (recurring.endType === 'AFTER_COUNT') return `After ${recurring.endCount} occurrences`
    if (recurring.endType === 'ON_DATE') return `Until ${format(new Date(recurring.endDate), 'MMM dd, yyyy')}`
    return ''
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle className="text-lg md:text-xl">Recurring FX Conversions</CardTitle>
            <CardDescription className="hidden md:block">Set up recurring foreign exchange transactions</CardDescription>
          </div>
          <Button onClick={() => handleOpenDialog()} size="sm" className="bg-primary hover:bg-primary/90 hidden md:flex">
            <Plus className="w-4 h-4 mr-2" />
            Add Recurring
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">
              {[...Array(2)].map((_, i) => (
                <Card key={i} className="border">
                  <CardContent className="pt-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 space-y-2">
                        <Skeleton className="h-6 w-48" />
                        <Skeleton className="h-4 w-32" />
                        <Skeleton className="h-4 w-64" />
                      </div>
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-6 w-10" />
                        <Skeleton className="h-8 w-8" />
                        <Skeleton className="h-8 w-8" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : recurringFXConversions.length > 0 ? (
            <div className="space-y-3">
              {recurringFXConversions.map((recurring) => (
                <Card key={recurring.id} className={`border ${!recurring.isActive ? 'opacity-60' : ''}`}>
                  <CardContent className="pt-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 space-y-2">
                        <div className="flex items-center gap-2">
                          <Repeat className="w-4 h-4 text-primary" />
                          <div className="flex items-center gap-2">
                            <span className="text-red-600">
                              -{formatNumberClean(recurring.fromAmount)} {recurring.fromCurrency}
                            </span>
                            <ArrowRightLeft className="w-3 h-3 text-gray-400" />
                            <span className="text-green-600">
                              +{formatNumberClean(recurring.toAmount)} {recurring.toCurrency}
                            </span>
                          </div>
                        </div>
                        {recurring.transactionCost > 0 && (
                          <div className="text-sm text-gray-600">
                            Cost: {formatNumberClean(recurring.transactionCost)} {recurring.transactionCostCurrency}
                          </div>
                        )}
                        <div className="text-sm text-gray-600">
                          {getFrequencyText(recurring)} &bull; Starts {format(new Date(recurring.startDate), 'MMM dd, yyyy')}
                        </div>
                        <div className="text-sm text-gray-600">{getEndText(recurring)}</div>
                        {recurring.remarks && (
                          <div className="text-sm text-gray-600">{recurring.remarks}</div>
                        )}
                        {recurring.tags && recurring.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {recurring.tags.map((tagId: string) => {
                              const tag = tags.find(t => t.id === tagId)
                              return tag ? (
                                <Badge
                                  key={tagId}
                                  style={{ backgroundColor: tag.color }}
                                  className="text-white text-xs"
                                >
                                  {tag.name}
                                </Badge>
                              ) : null
                            })}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={recurring.isActive}
                          onCheckedChange={() => handleToggleActive(recurring)}
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleOpenDialog(recurring)}
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDelete(recurring.id)}
                        >
                          <Trash2 className="w-4 h-4 text-red-600" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <div className="text-center py-8 text-gray-500">
              <p>No recurring FX conversions set up yet.</p>
              <p className="text-sm mt-2">Create one to automatically generate future FX conversions.</p>
            </div>
          )}
        </CardContent>
      </Card>

      <RecurringFXConversionFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingRecurring={editingRecurring}
        tags={tags}
        currency={currency}
      />
    </>
  )
}
