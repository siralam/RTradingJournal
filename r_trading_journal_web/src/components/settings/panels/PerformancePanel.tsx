import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUserSettings, useUpdateUserSettings } from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import { Switch } from '../../ds-primitives/switch';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { SettingsShimmer } from '../../LoadingShimmers';

export function PerformancePanel() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const settingsQuery = useUserSettings();
  const updateSettings = useUpdateUserSettings();

  const serverIncludeFx = settingsQuery.data?.includeFXInPerformance ?? false;
  const [includeFx, setIncludeFx] = useState<boolean>(serverIncludeFx);

  const dirty = !!settingsQuery.data && includeFx !== serverIncludeFx;
  useEffect(() => {
    if (!dirty) setIncludeFx(serverIncludeFx);
  }, [serverIncludeFx, dirty]);

  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }

  const onSave = () => {
    updateSettings.mutate(
      { includeFXInPerformance: includeFx },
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

  const onDiscard = () =>
    setIncludeFx(settingsQuery.data!.includeFXInPerformance ?? false);

  return (
    <PanelLayout
      title={t('settings.navPerformance')}
      sub={t('settings.performancePanelSub')}
      dirty={dirty}
      saving={updateSettings.isPending}
      onSave={onSave}
      onDiscard={onDiscard}
    >
      <PanelCard>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <label
              htmlFor="settings-include-fx"
              className="block text-[13px] font-medium text-fg"
            >
              {t('settings.includeFXInPerformance')}
            </label>
            <p className="mt-1 text-xs text-fg-muted leading-[1.5]">
              {t('settings.includeFXInPerformanceDescription')}
            </p>
          </div>
          <Switch
            id="settings-include-fx"
            checked={includeFx}
            onCheckedChange={setIncludeFx}
            className="shrink-0"
          />
        </div>
      </PanelCard>
    </PanelLayout>
  );
}
