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
import { ZERO } from '../../../utils/decimal';
import { computeRValue } from '../../../utils/calculations';
import { RValueSummary } from '../RValueSummary';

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
  const metricsQuery = usePortfolioMetrics();
  const updateSettings = useUpdateUserSettings();
  const [rPct, setRPct] = useState<Decimal | null>(serverPct);

  // Empty input is treated as invalid (not a hidden fallback) — dirty is only
  // true when the user has entered a different valid value, and Save is
  // disabled until then.
  const dirty = rPct !== null && !rPct.equals(serverPct);

  const nav = metricsQuery.data?.nav ?? ZERO;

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

      {/* Hidden while the field is empty: an unknown R % has no R value,
          and a $0.00 here would be a made-up number. */}
      {nav.gt(0) && rPct !== null && (
        <div className="mt-3.5">
          <RValueSummary
            rValue={computeRValue(nav, rPct)}
            nav={nav}
            percentage={rPct}
            currency={currency}
          />
        </div>
      )}
    </PanelLayout>
  );
}
