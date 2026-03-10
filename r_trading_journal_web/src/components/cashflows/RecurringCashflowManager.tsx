import { useState } from 'react'
import { Tag } from '../../types'
import { useRecurringCashflows, useDeleteRecurringCashflow } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { Plus, Pencil, Trash2, Repeat, Clock } from 'lucide-react'
import { formatNumberClean } from '../../utils/calculations'
import { format } from 'date-fns'
import { Badge } from '../ui/badge'
import { RecurringListShimmer } from '../LoadingShimmers'
import { RecurringCashflowFormDialog } from './RecurringCashflowFormDialog'

interface RecurringCashflowManagerProps {
  tags: Tag[]
  currency: string
}

export function RecurringCashflowManager({ 
  tags,
  currency
}: RecurringCashflowManagerProps) {
  const dialog = useDialog()
  const recurringQuery = useRecurringCashflows()
  const deleteMutation = useDeleteRecurringCashflow()
  const recurringCashflows = recurringQuery.data ?? []
  const isLoading = recurringQuery.isLoading
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingRecurring, setEditingRecurring] = useState<any | null>(null)

  const handleOpenDialog = (recurring?: any) => {
    setEditingRecurring(recurring || null)
    setIsDialogOpen(true)
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Recurring Cashflow',
      message: 'Are you sure you want to delete this recurring cashflow? Future cashflows from this rule will also be removed.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteMutation.mutateAsync(id)
    } catch (error) {
      console.error('Error deleting recurring cashflow:', error)
      dialog.error('Failed to delete recurring cashflow. Please try again.')
    }
  }

  const getFrequencyText = (rec: any) => {
    const intervalNum = rec.interval
    const freq = rec.frequency.toLowerCase()
    if (intervalNum === 1) {
      return freq === 'daily' ? 'Daily' : 
             freq === 'weekly' ? 'Weekly' :
             freq === 'monthly' ? 'Monthly' : 'Yearly'
    }
    return `Every ${intervalNum} ${freq === 'daily' ? 'days' : 
                                     freq === 'weekly' ? 'weeks' :
                                     freq === 'monthly' ? 'months' : 'years'}`
  }

  const getEndText = (rec: any) => {
    if (rec.endType === 'NEVER') return 'Never ends'
    if (rec.endType === 'AFTER_COUNT') return `Ends after ${rec.endCount} occurrences`
    if (rec.endType === 'ON_DATE') return `Ends on ${format(new Date(rec.endDate), 'MMM d, yyyy')}`
    return ''
  }

  return (
    <>
      <Card className="mt-6">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle className="text-xl md:text-2xl flex items-center gap-2">
              <Repeat className="w-5 h-5" />
              Recurring Cashflows
            </CardTitle>
            <CardDescription className="hidden md:block">Automate regular deposits and withdrawals</CardDescription>
          </div>
          <Button onClick={() => handleOpenDialog()} className="bg-primary hover:bg-primary/90">
            <Plus className="w-4 h-4 mr-2" />
            Add Recurring
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <RecurringListShimmer />
          ) : recurringCashflows.length > 0 ? (
            <div className="space-y-3">
              {recurringCashflows.map(rec => (
                <div key={rec.id} className="border rounded-lg p-4 hover:bg-accent/50 transition-colors">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-2">
                        <Badge variant={rec.type === 'DEPOSIT' ? 'default' : rec.type === 'WITHDRAWAL' ? 'destructive' : 'secondary'}>
                          {rec.type}
                        </Badge>
                        <span className="text-lg">{formatNumberClean(rec.amount)} {rec.currency}</span>
                        {!rec.isActive && (
                          <Badge variant="outline" className="text-xs">Inactive</Badge>
                        )}
                      </div>
                      
                      <div className="space-y-1 text-sm text-muted-foreground">
                        <div className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{getFrequencyText(rec)}</span>
                        </div>
                        <div>Starts: {format(new Date(rec.startDate), 'MMM d, yyyy')}</div>
                        <div>{getEndText(rec)}</div>
                        {rec.remarks && (
                          <div className="text-xs mt-2 italic">{rec.remarks}</div>
                        )}
                        {rec.tags && rec.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-2">
                            {rec.tags.map((tagId: string) => {
                              const tag = tags.find(t => t.id === tagId)
                              return tag ? (
                                <Badge key={tagId} variant="outline" className="text-xs">
                                  <div 
                                    className="w-2 h-2 rounded-full mr-1" 
                                    style={{ backgroundColor: tag.color }}
                                  />
                                  {tag.name}
                                </Badge>
                              ) : null
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                    
                    <div className="flex gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleOpenDialog(rec)}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleDelete(rec.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              <Repeat className="w-12 h-12 mx-auto mb-3 opacity-50" />
              <p>No recurring cashflows set up yet</p>
              <p className="text-sm mt-1">Click "Add Recurring" to create your first automated cashflow</p>
            </div>
          )}
        </CardContent>
      </Card>

      <RecurringCashflowFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingRecurring={editingRecurring}
        tags={tags}
        currency={currency}
      />
    </>
  )
}
