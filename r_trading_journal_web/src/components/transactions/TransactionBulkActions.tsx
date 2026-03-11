import { Button } from '../ui/button'
import { Trash2 } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'

interface TransactionBulkActionsProps {
  selectedCount: number
  onClear: () => void
  onDelete: () => void
  isDeleting: boolean
}

export function TransactionBulkActions({ selectedCount, onClear, onDelete, isDeleting }: TransactionBulkActionsProps) {
  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -20 }}
          transition={{ duration: 0.2 }}
          className="fixed top-0 left-0 right-0 z-50 bg-primary text-white shadow-lg"
        >
          <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="font-medium">
                {selectedCount} {selectedCount === 1 ? 'transaction' : 'transactions'} selected
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={onClear}
                className="bg-white/10 hover:bg-white/20 text-white border-0"
              >
                Clear Selection
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={onDelete}
                disabled={isDeleting}
                className="bg-red-600 hover:bg-red-700"
              >
                <Trash2 className="w-4 h-4 mr-2" />
                {isDeleting ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
