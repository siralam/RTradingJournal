import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Decimal } from '../../../utils/decimal';
import {
  useUserSettings,
  useUpdateUserSettings,
  usePortfolioMetrics,
} from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import { DecimalInput } from '../../ds-primitives/decimal-input';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { Field } from '../Field';
import { SettingsShimmer } from '../../LoadingShimmers';
import { formatCurrency } from '../../../utils/calculations';
import { ZERO } from '../../../utils/decimal';

export function RUnitPanel() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const settingsQuery = useUserSettings();
  const metricsQuery = usePortfolioMetrics();
  const updateSettings = useUpdateUserSettings();

  const serverPct = settingsQuery.data?.rPercentage ?? null;
  const [rPct, setRPct] = useState<Decimal | null>(serverPct);

  // Empty input is treated as invalid (not a hidden fallback) — dirty is only
  // true when the user has entered a different valid value, and Save is
  // disabled until then. This avoids the prior footgun where dirty used 0 as
  // the empty placeholder while save silently wrote 1.0.
  const dirty = rPct !== null && serverPct !== null && !rPct.equals(serverPct);
  useEffect(() => {
    if (serverPct && !dirty) setRPct(serverPct);
  }, [serverPct, dirty]);

  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }

  const nav = metricsQuery.data?.nav ?? ZERO;
  const rValue = nav.times(rPct ?? ZERO).div(100);

  const onSave = () => {
    if (rPct === null) return;
    updateSettings.mutate(
      { rPercentage: rPct },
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

  const onDiscard = () => setRPct(settingsQuery.data!.rPercentage);

  return (
    <PanelLayout
      title={t('settings.navRUnit')}
      sub={t('settings.rUnitPanelSub')}
      dirty={dirty}
      saving={updateSettings.isPending}
      onSave={onSave}
      onDiscard={onDiscard}
    >
      <PanelCard>
        <Field
          label={t('settings.rUnit')}
          htmlFor="settings-r-pct"
          hint={t('settings.rUnitTypicalRange')}
        >
          <DecimalInput id="settings-r-pct" value={rPct} onChange={setRPct} />
        </Field>
      </PanelCard>

      {nav.gt(0) && (
        <div className="mt-3.5 rounded-lg border border-primary/20 bg-primary-soft/40 px-4 py-3">
          <div className="text-xs text-fg-muted">
            {t('settings.currentRValue')}
          </div>
          <div className="mt-0.5 text-xl font-semibold tabular-nums text-fg">
            {formatCurrency(rValue, settingsQuery.data.currency)}
          </div>
          <div className="mt-1 text-xs text-fg-muted">
            {t('settings.basedOnNav', {
              nav: formatCurrency(nav, settingsQuery.data.currency),
              percentage: (rPct ?? ZERO).toString(),
            })}
          </div>
        </div>
      )}
    </PanelLayout>
  );
}
