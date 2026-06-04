import { useTranslation } from 'react-i18next';
import { Button } from '../ds-primitives/button';
import { Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface CashflowBulkActionsProps {
  selectedCount: number;
  onClear: () => void;
  onDelete: () => void;
  isDeleting: boolean;
}

/** Top-banner bulk-action bar for the cashflows list. Mirrors the transactions
 *  / positions redesign (replaces the old bottom-pill `BulkActionBar`). */
export function CashflowBulkActions({
  selectedCount,
  onClear,
  onDelete,
  isDeleting,
}: CashflowBulkActionsProps) {
  const { t } = useTranslation();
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
          <div className="max-w-[1440px] mx-auto px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="font-medium">
                {t('cashflows.selectedCount', { count: selectedCount })}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={onClear}
                className="bg-white/10 hover:bg-white/20 text-white border-0"
              >
                {t('common.clearSelection')}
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
  );
}
