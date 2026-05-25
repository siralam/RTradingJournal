import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUserSettings, useUpdateUserSettings } from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import { CurrencySelect } from '../../ds-primitives/currency-select';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { Field } from '../Field';
import { SettingsShimmer } from '../../LoadingShimmers';

export function CurrencyPanel() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const settingsQuery = useUserSettings();
  const updateSettings = useUpdateUserSettings();

  const serverCurrency = settingsQuery.data?.currency ?? null;
  const [currency, setCurrency] = useState<string>(serverCurrency ?? 'USD');

  // Re-sync only when there's no pending edit; otherwise a background refetch
  // (window focus, mutation invalidation) would silently overwrite the user's
  // typing.
  const dirty = serverCurrency !== null && currency !== serverCurrency;
  useEffect(() => {
    if (serverCurrency && !dirty) setCurrency(serverCurrency);
  }, [serverCurrency, dirty]);

  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }

  const onSave = () => {
    updateSettings.mutate(
      { currency },
      {
        onSuccess: () => {
          void dialog.success(t('settings.settingsSavedSuccess'));
        },
        onError: () => {
          void dialog.error(t('settings.settingsSaveFailed'));
        },
      },
    );
  };

  const onDiscard = () => setCurrency(settingsQuery.data!.currency);

  return (
    <PanelLayout
      title={t('settings.navCurrency')}
      sub={t('settings.currencyPanelSub')}
      dirty={dirty}
      saving={updateSettings.isPending}
      onSave={onSave}
      onDiscard={onDiscard}
    >
      <PanelCard>
        <Field
          label={t('settings.primaryCurrency')}
          htmlFor="settings-currency"
          hint={t('settings.currencyNote')}
        >
          <CurrencySelect
            id="settings-currency"
            value={currency}
            onValueChange={setCurrency}
          />
        </Field>
      </PanelCard>
    </PanelLayout>
  );
}
