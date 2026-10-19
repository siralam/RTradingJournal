import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUserSettings, useUpdateUserSettings } from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import { RadioGroup, RadioGroupItem } from '../../ds-primitives/radio-group';
import { Label } from '../../ds-primitives/label';
import { DeltaPill } from '../../ds';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { Field } from '../Field';
import { SettingsShimmer } from '../../LoadingShimmers';
import {
  applyPriceColors,
  resolvePriceColors,
  type PriceColors,
} from '../../../utils/priceColors';

const OPTIONS: Record<PriceColors, { labelKey: string; hintKey: string }> = {
  'up-green': {
    labelKey: 'settings.priceColorsUpGreen',
    hintKey: 'settings.priceColorsUpGreenHint',
  },
  'up-red': {
    labelKey: 'settings.priceColorsUpRed',
    hintKey: 'settings.priceColorsUpRedHint',
  },
};
const OPTION_ORDER: PriceColors[] = ['up-green', 'up-red'];

export function DisplayPanel() {
  const settingsQuery = useUserSettings();
  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }
  return (
    // An API without the field yet (web deployed first) = not chosen.
    <DisplayPanelInner
      serverPriceColors={settingsQuery.data.priceColors ?? null}
    />
  );
}

function DisplayPanelInner({
  serverPriceColors,
}: {
  /** `null` = not chosen yet: the browser language decides. */
  serverPriceColors: PriceColors | null;
}) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const updateSettings = useUpdateUserSettings();
  const labelId = useId();
  // With no saved choice, NOTHING is selected. Pre-selecting the option the
  // browser language picks would leave Save disabled for it, so a user who
  // agrees with that pick could never save it. The hint names the colours
  // shown until they choose. Once saved, there is no "automatic" option to go
  // back to (owner's call).
  const [priceColors, setPriceColors] = useState<PriceColors | null>(
    serverPriceColors,
  );
  const dirty = priceColors !== serverPriceColors;
  const autoLabel = t(OPTIONS[resolvePriceColors(null)].labelKey);

  const onSave = () => {
    // `dirty` is false while nothing is picked, so this never runs with null.
    if (priceColors === null) return;
    updateSettings.mutate(
      { priceColors },
      {
        onSuccess: () => {
          // Show it at once. The settings refetch applies the same value
          // again (useAccountPreferences), which changes nothing.
          applyPriceColors(priceColors);
          void dialog.success(t('settings.settingsSavedSuccess'));
        },
        onError: () => {
          void dialog.error(t('settings.settingsSaveFailed'));
        },
      },
    );
  };

  const onDiscard = () => setPriceColors(serverPriceColors);

  return (
    <PanelLayout
      title={t('settings.navDisplay')}
      sub={t('settings.displayPanelSub')}
      dirty={dirty}
      saving={updateSettings.isPending}
      onSave={onSave}
      onDiscard={onDiscard}
    >
      <PanelCard>
        <Field
          label={t('settings.priceColorsLabel')}
          hint={
            serverPriceColors === null
              ? `${t('settings.priceColorsHint')} ${t('settings.priceColorsAutoHint', { current: autoLabel })}`
              : t('settings.priceColorsHint')
          }
        >
          <RadioGroup
            aria-label={t('settings.priceColorsLabel')}
            // '' matches no option: nothing selected until the user picks.
            value={priceColors ?? ''}
            onValueChange={(v) => setPriceColors(v as PriceColors)}
            className="grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {OPTION_ORDER.map((value) => (
              <Label
                key={value}
                htmlFor={`${labelId}-${value}`}
                className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 has-[[data-state=checked]]:border-primary"
              >
                <RadioGroupItem
                  id={`${labelId}-${value}`}
                  value={value}
                  className="mt-0.5"
                />
                <span className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-sm font-medium text-fg">
                    {t(OPTIONS[value].labelKey)}
                  </span>
                  <span className="text-xs font-normal text-fg-muted">
                    {t(OPTIONS[value].hintKey)}
                  </span>
                  {/* A preview in this option's own colours, whatever the
                      page currently shows (see section 4 of globals.css). */}
                  <span
                    data-price-direction={value}
                    className="flex gap-1.5"
                    aria-hidden="true"
                  >
                    <DeltaPill tone="pos">+2.40%</DeltaPill>
                    <DeltaPill tone="neg">−1.15%</DeltaPill>
                  </span>
                </span>
              </Label>
            ))}
          </RadioGroup>
        </Field>
      </PanelCard>
    </PanelLayout>
  );
}
