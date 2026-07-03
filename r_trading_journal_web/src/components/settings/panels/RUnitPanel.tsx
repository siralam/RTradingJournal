import { useState } from 'react';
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
import { useMasking } from '../../../masking-context';

export function RUnitPanel() {
  const settingsQuery = useUserSettings();
  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }
  return (
    <RUnitPanelInner
      serverPct={settingsQuery.data.rPercentage}
      currency={settingsQuery.data.currency}
    />
  );
}

function RUnitPanelInner({
  serverPct,
  currency,
}: {
  serverPct: Decimal;
  currency: string;
}) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const { mask } = useMasking();
  const metricsQuery = usePortfolioMetrics();
  const updateSettings = useUpdateUserSettings();
  const [rPct, setRPct] = useState<Decimal | null>(serverPct);

  // Empty input is treated as invalid (not a hidden fallback) — dirty is only
  // true when the user has entered a different valid value, and Save is
  // disabled until then.
  const dirty = rPct !== null && !rPct.equals(serverPct);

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

  const onDiscard = () => setRPct(serverPct);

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
            {mask(formatCurrency(rValue, currency))}
          </div>
          <div className="mt-1 text-xs text-fg-muted">
            {t('settings.basedOnNav', {
              nav: mask(formatCurrency(nav, currency)),
              percentage: (rPct ?? ZERO).toString(),
            })}
          </div>
        </div>
      )}
    </PanelLayout>
  );
}
