import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUserSettings, useUpdateUserSettings } from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ds-primitives/select';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { Field } from '../Field';
import { SettingsShimmer } from '../../LoadingShimmers';
import { applyLanguagePreference } from '../../../utils/language';

const SYSTEM = 'system';

function normalise(value: string | null | undefined): string {
  return value ?? SYSTEM;
}

export function LanguagePanel() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const settingsQuery = useUserSettings();
  const updateSettings = useUpdateUserSettings();

  const serverLang = normalise(settingsQuery.data?.preferredLanguage);
  const [lang, setLang] = useState<string>(serverLang);

  const dirty = !!settingsQuery.data && lang !== serverLang;
  useEffect(() => {
    if (!dirty) setLang(serverLang);
  }, [serverLang, dirty]);

  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }

  const onSave = () => {
    const nextLanguage = lang === SYSTEM ? null : lang;
    updateSettings.mutate(
      { preferredLanguage: nextLanguage },
      {
        onSuccess: () => {
          // The bundle-load can reject (network failure). Surface it as an
          // error toast so the user knows the save itself succeeded but the
          // UI didn't switch language yet — falling silent would be worse.
          applyLanguagePreference(nextLanguage)
            .then(() => dialog.success(t('settings.settingsSavedSuccess')))
            .catch(() => dialog.error(t('settings.settingsSaveFailed')));
        },
        onError: () => {
          void dialog.error(t('settings.settingsSaveFailed'));
        },
      },
    );
  };

  const onDiscard = () =>
    setLang(normalise(settingsQuery.data!.preferredLanguage));

  return (
    <PanelLayout
      title={t('settings.navLanguage')}
      sub={t('settings.languagePanelSub')}
      dirty={dirty}
      saving={updateSettings.isPending}
      onSave={onSave}
      onDiscard={onDiscard}
    >
      <PanelCard>
        <Field
          label={t('settings.preferredLanguage')}
          htmlFor="settings-language"
          hint={t('settings.preferredLanguageDescription')}
        >
          <Select value={lang} onValueChange={setLang}>
            <SelectTrigger id="settings-language">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SYSTEM}>
                {t('settings.languageSystemDefault')}
              </SelectItem>
              <SelectItem value="en">English</SelectItem>
              <SelectItem value="zh-TW">繁體中文</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </PanelCard>
    </PanelLayout>
  );
}
