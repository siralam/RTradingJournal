import { FXConversionManager } from '../components/fx-conversions/FXConversionManager';
import { useTags, useUserSettings } from '../hooks';
import { useAddDialogTrigger } from './useAddDialogTrigger';

export function FXConversionsPage() {
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();
  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);

  return (
    <FXConversionManager
      tags={tagsQuery.data ?? []}
      currency={settingsQuery.data?.currency ?? 'USD'}
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
      isLoading={tagsQuery.isLoading || settingsQuery.isLoading}
    />
  );
}
