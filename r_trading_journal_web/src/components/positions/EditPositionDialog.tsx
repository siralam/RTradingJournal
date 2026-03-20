import { useState, useEffect } from 'react'
import { Position, Tag } from '../../types'
import { useUpdatePosition, useDeletePosition } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { DateTimePicker } from '../ui/date-time-picker'
import { Textarea } from '../ui/textarea'
import { TagSelector } from '../TagSelector'

interface EditPositionDialogProps {
  position: Position | null
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  tags: Tag[]
  rPercentage: number
  positionRecordId?: string
  metadata: any
  transactionCount: number
  entryDateTime: Date | null
}

export function EditPositionDialog({
  position, isOpen, onOpenChange, tags, rPercentage,
  positionRecordId, metadata, transactionCount, entryDateTime,
}: EditPositionDialogProps) {
  const dialog = useDialog()
  const updatePositionMutation = useUpdatePosition()
  const deletePositionMutation = useDeletePosition()
  const isSubmitting = updatePositionMutation.isPending || deletePositionMutation.isPending

  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [initialStopLoss, setInitialStopLoss] = useState('')
  const [currentStopLoss, setCurrentStopLoss] = useState('')
  const [editExchange, setEditExchange] = useState('')
  const [editCurrency, setEditCurrency] = useState('')
  const [editEntryDateTime, setEditEntryDateTime] = useState<Date | null>(null)
  const [editRemarks, setEditRemarks] = useState('')

  useEffect(() => {
    if (position && isOpen) {
      setSelectedTags(position.tags)
      setInitialStopLoss(metadata?.initialStopLoss?.toString() || '')
      setCurrentStopLoss(metadata?.currentStopLoss?.toString() || '')
      setEditExchange(metadata?.exchange || '')
      setEditCurrency(metadata?.currency || '')
      setEditEntryDateTime(entryDateTime)
      setEditRemarks(metadata?.remarks || '')
    }
  }, [position, isOpen])

  const toggleTag = (tagId: string) => {
    setSelectedTags(prev =>
      prev.includes(tagId) ? prev.filter(id => id !== tagId) : [...prev, tagId]
    )
  }

  const handleSave = async () => {
    if (!position || !positionRecordId) {
      dialog.error('Position not found. Please try again.')
      return
    }

    try {
      const updateData: any = { tags: selectedTags }
      if (initialStopLoss) updateData.initialStopLoss = parseFloat(initialStopLoss)
      if (currentStopLoss) updateData.currentStopLoss = parseFloat(currentStopLoss)
      if (editExchange) updateData.exchange = editExchange
      if (editCurrency) updateData.currency = editCurrency.toUpperCase()
      if (editEntryDateTime) updateData.entryDate = editEntryDateTime.toISOString()
      if (editRemarks !== undefined) updateData.remarks = editRemarks

      await updatePositionMutation.mutateAsync({ id: positionRecordId, data: updateData })
      onOpenChange(false)
    } catch (error) {
      console.error('Error updating position:', error)
      dialog.error('Failed to update position. Please try again.')
    }
  }

  const handleDelete = async () => {
    if (!position || !positionRecordId) {
      dialog.error('Position not found. Please try again.')
      return
    }

    const confirmed = await dialog.showDialog({
      title: 'Delete Position',
      message: `Are you sure you want to delete ${position.ticker}? This will permanently delete the position and all ${transactionCount} associated transaction(s). This action cannot be undone.`,
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })

    if (!confirmed) return

    try {
      await deletePositionMutation.mutateAsync(positionRecordId)
      onOpenChange(false)
    } catch (error) {
      console.error('Error deleting position:', error)
      dialog.error('Failed to delete position. Please try again.')
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Position: {position?.ticker}</DialogTitle>
          <DialogDescription>Update position details, tags, and risk parameters</DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          {position?.assetType === 'STOCK' && (
            <div className="space-y-2">
              <Label htmlFor="editExchange">Exchange</Label>
              <Input
                id="editExchange"
                placeholder="e.g. NASDAQ, NYSE"
                value={editExchange}
                onChange={(e) => setEditExchange(e.target.value)}
              />
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="editCurrency">Currency</Label>
            <Input
              id="editCurrency"
              value={editCurrency}
              onChange={(e) => setEditCurrency(e.target.value.toUpperCase())}
              placeholder="USD"
              maxLength={3}
            />
            <p className="text-xs text-gray-500">
              Currency the asset is priced in
            </p>
          </div>

          <div className="space-y-2">
            <Label>Entry Date & Time</Label>
            <DateTimePicker
              value={editEntryDateTime}
              onChange={(newValue) => setEditEntryDateTime(newValue)}
            />
          </div>

          <TagSelector
            tags={tags}
            selectedTags={selectedTags}
            onToggle={toggleTag}
          />

          <div className="space-y-2">
            <Label htmlFor="initialStopLoss">Initial Stop Loss Price</Label>
            <Input
              id="initialStopLoss"
              type="number"
              step="0.01"
              placeholder=""
              value={initialStopLoss}
              onChange={(e) => setInitialStopLoss(e.target.value)}
            />
            <p className="text-xs text-gray-500">
              Used to calculate position size in R units at entry
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="currentStopLoss">Current Stop Loss Price</Label>
            <Input
              id="currentStopLoss"
              type="number"
              step="0.01"
              placeholder=""
              value={currentStopLoss}
              onChange={(e) => setCurrentStopLoss(e.target.value)}
            />
            <p className="text-xs text-gray-500">
              Used to calculate current risk in R units. R = {rPercentage}% of NAV
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="editRemarks">Remarks</Label>
            <Textarea
              id="editRemarks"
              value={editRemarks}
              onChange={(e) => setEditRemarks(e.target.value)}
              placeholder="Optional notes about this position..."
              rows={3}
            />
          </div>

          <div className="flex gap-2">
            <Button onClick={handleSave} className="flex-1 bg-primary hover:bg-primary/90" disabled={isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Save Changes'}
            </Button>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Deleting...' : 'Delete'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
