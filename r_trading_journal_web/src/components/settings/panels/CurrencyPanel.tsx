import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUserSettings, useUpdateUserSettings } from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import { CurrencySelect } from '../../ds-primitives/currency-select';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { Field } from '../Field';
import { SettingsShimmer } from '../../LoadingShimmers';

/**
 * Outer / inner split: the outer component gates on `settingsQuery.data` so
 * the inner only mounts once a real server value is known. Inside,
 * `useState` initialises from the loaded value exactly once and is never
 * re-synced from server data — so dirty stays a function of "what the user
 * typed" vs "what the server said when we last loaded". A background refetch
 * that returns a different value would surface as dirty, which is the
 * correct signal that the server changed under the user.
 */
export function CurrencyPanel() {
  const settingsQuery = useUserSettings();
  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }
  return <CurrencyPanelInner serverCurrency={settingsQuery.data.currency} />;
}

function CurrencyPanelInner({ serverCurrency }: { serverCurrency: string }) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const updateSettings = useUpdateUserSettings();
  const [currency, setCurrency] = useState<string>(serverCurrency);
  const dirty = currency !== serverCurrency;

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

  const onDiscard = () => setCurrency(serverCurrency);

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
