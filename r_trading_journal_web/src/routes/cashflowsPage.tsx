import { CashflowManager } from '../components/cashflows/CashflowManager';
import { useTags, useUserSettings } from '../hooks';
import { useAddDialogTrigger } from './useAddDialogTrigger';

export function CashflowsPage() {
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();
  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);

  return (
    <CashflowManager
      tags={tagsQuery.data ?? []}
      currency={settingsQuery.data?.currency ?? 'USD'}
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
      isLoading={tagsQuery.isLoading || settingsQuery.isLoading}
    />
  );
}
