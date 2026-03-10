import { BulkActionBar } from '../BulkActionBar'

interface PositionBulkActionsProps {
  selectedCount: number
  onClear: () => void
  onDelete: () => void
  isDeleting: boolean
}

export function PositionBulkActions({ selectedCount, onClear, onDelete, isDeleting }: PositionBulkActionsProps) {
  return (
    <BulkActionBar
      selectedCount={selectedCount}
      itemLabel="position"
      onClear={onClear}
      onDelete={onDelete}
      isDeleting={isDeleting}
    />
  )
}
