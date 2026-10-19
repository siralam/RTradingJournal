import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { getTimeZones, type TimeZone } from '@vvo/tzdb';
import { useUserSettings, useUpdateUserSettings } from '../../../hooks';
import { queryKeys } from '../../../hooks/queryKeys';
import { useDialog } from '../../DialogProvider';
import { TimezoneCombobox } from '../../ds-primitives/timezone-combobox';
import { CheckboxField } from '../../ds';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { Field, FieldDivider } from '../Field';
import { SettingsShimmer } from '../../LoadingShimmers';

// Pre-loaded once at module level — identical pattern to timezone-combobox.tsx.
const ALL_ZONES: TimeZone[] = getTimeZones();

// Resolves an IANA zone name to a human-readable city label (English).
// Used in the checkbox description to name the old and new zones.
function cityLabel(ianaName: string): string {
  const zone = ALL_ZONES.find((z) => z.name === ianaName);
  return zone?.mainCities[0] ?? ianaName;
}

// ---------------------------------------------------------------------------
// Outer — loading guard (null value while settings are in flight)
// ---------------------------------------------------------------------------

export function TimezonePanel() {
  const settingsQuery = useUserSettings();
  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }
  return (
    <TimezonePanelInner serverTimezone={settingsQuery.data.timezone ?? null} />
  );
}

// ---------------------------------------------------------------------------
// Inner — receives the saved value as a prop
// ---------------------------------------------------------------------------

function TimezonePanelInner({
  serverTimezone,
}: {
  serverTimezone: string | null;
}) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const queryClient = useQueryClient();
  const updateSettings = useUpdateUserSettings();

  const [tz, setTz] = useState<string | null>(serverTimezone);
  const [shiftSchedules, setShiftSchedules] = useState(false);

  // `dirty` only when the user has selected a different TZ from the server value.
  const dirty = tz !== null && tz !== serverTimezone;

  // The shift checkbox is only meaningful (and visible) when the TZ changed.
  const showShiftOption = dirty;

  const onSave = () => {
    if (!tz) return;
    updateSettings.mutate(
      {
        timezone: tz,
        ...(showShiftOption && shiftSchedules
          ? { shiftRecurringSchedules: true }
          : {}),
      },
      {
        onSuccess: () => {
          void dialog.success(t('settings.settingsSavedSuccess'));
          // Reset shift checkbox after a successful save.
          setShiftSchedules(false);
          // When recurring templates were rebased on the backend, invalidate
          // their cached lists so the user sees fresh schedule dates immediately.
          if (showShiftOption && shiftSchedules) {
            void queryClient.invalidateQueries({
              queryKey: queryKeys.recurringCashflows.all,
            });
            void queryClient.invalidateQueries({
              queryKey: queryKeys.recurringFxConversions.all,
            });
          }
        },
        onError: () => {
          void dialog.error(t('settings.settingsSaveFailed'));
        },
      },
    );
  };

  const onDiscard = () => {
    setTz(serverTimezone);
    setShiftSchedules(false);
  };

  const newCityLabel = tz ? cityLabel(tz) : '';
  const savedCityLabel = serverTimezone ? cityLabel(serverTimezone) : 'UTC';

  return (
    <PanelLayout
      title={t('settings.navTimezone')}
      sub={t('settings.timezonePanelSub')}
      dirty={dirty}
      saving={updateSettings.isPending}
      onSave={onSave}
      onDiscard={onDiscard}
      // Disable Save when no TZ selected or still loading.
      primaryLabel={t('settings.saveChanges')}
    >
      <PanelCard>
        <Field
          label={t('settings.timezoneFieldLabel')}
          htmlFor="settings-timezone"
          hint={t('settings.timezoneFieldHint')}
        >
          <TimezoneCombobox
            id="settings-timezone"
            value={tz}
            onChange={(newTz) => {
              setTz(newTz);
              // Reset the shift option whenever a new TZ is selected so a
              // previously checked state never carries over to a new selection.
              setShiftSchedules(false);
            }}
            disabled={updateSettings.isPending}
          />
        </Field>

        {showShiftOption && (
          <>
            <FieldDivider />
            <CheckboxField
              id="settings-tz-shift"
              checked={shiftSchedules}
              onCheckedChange={(v) => setShiftSchedules(v === true)}
              title={t('settings.timezoneMigrateTitle')}
              description={t('settings.timezoneMigrateDesc', {
                newCity: newCityLabel,
                savedCity: savedCityLabel,
              })}
            />
          </>
        )}
      </PanelCard>
    </PanelLayout>
  );
}
