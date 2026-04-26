import { useTranslation } from 'react-i18next';
import { BulkActionBar } from '../BulkActionBar';

interface PositionBulkActionsProps {
  selectedCount: number;
  onClear: () => void;
  onDelete: () => void;
  isDeleting: boolean;
}

export function PositionBulkActions({
  selectedCount,
  onClear,
  onDelete,
  isDeleting,
}: PositionBulkActionsProps) {
  const { t } = useTranslation();
  return (
    <BulkActionBar
      selectedCount={selectedCount}
      selectionText={t('positions.selectedCount', { count: selectedCount })}
      onClear={onClear}
      onDelete={onDelete}
      isDeleting={isDeleting}
    />
  );
}
