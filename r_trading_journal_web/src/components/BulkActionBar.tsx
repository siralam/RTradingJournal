import { useTranslation } from 'react-i18next'
import { Button } from './ui/button'
import { Trash2 } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'

interface BulkActionBarProps {
  selectedCount: number
  selectionText: string
  onClear: () => void
  onDelete: () => void
  isDeleting: boolean
}

export function BulkActionBar({ selectedCount, selectionText, onClear, onDelete, isDeleting }: BulkActionBarProps) {
  const { t } = useTranslation()
  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <motion.div
          initial={{ y: 100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 100, opacity: 0 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
          className="fixed bottom-6 left-1/2 transform -translate-x-1/2 z-50"
        >
          <div className="bg-white border border-gray-200 rounded-lg shadow-lg px-6 py-4 flex items-center gap-4">
            <span className="text-sm text-gray-700">
              {selectionText}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={onClear}
              >
                {t('common.cancel')}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={onDelete}
                disabled={isDeleting}
                className="bg-red-600 hover:bg-red-700"
              >
                <Trash2 className="w-4 h-4 mr-2" />
                {isDeleting ? t('common.deleting') : t('common.delete')}
              </Button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
