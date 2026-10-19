import { useState } from 'react';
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
import i18n from '../../../i18n';

const SYSTEM = 'system';

function normalise(value: string | null | undefined): string {
  return value ?? SYSTEM;
}

export function LanguagePanel() {
  const settingsQuery = useUserSettings();
  if (settingsQuery.isLoading || !settingsQuery.data) {
    return <SettingsShimmer />;
  }
  return (
    <LanguagePanelInner
      serverLang={normalise(settingsQuery.data.preferredLanguage)}
    />
  );
}

function LanguagePanelInner({ serverLang }: { serverLang: string }) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const updateSettings = useUpdateUserSettings();
  const [lang, setLang] = useState<string>(serverLang);
  const dirty = lang !== serverLang;

  const onSave = () => {
    const nextLanguage = lang === SYSTEM ? null : lang;
    updateSettings.mutate(
      { preferredLanguage: nextLanguage },
      {
        onSuccess: () => {
          // The bundle-load can reject (network failure). Surface it as an
          // error toast so the user knows the save itself succeeded but the
          // UI didn't switch language yet — falling silent would be worse.
          //
          // Strings post-changeLanguage are looked up via `i18n.t` directly
          // (not the panel-closure `t` from useTranslation). react-i18next's
          // `t` can stay bound to the pre-change language until the next
          // render flushes, which would otherwise land the toast body in the
          // old language even though the title (computed by DialogProvider
          // moments later) is already in the new one.
          applyLanguagePreference(nextLanguage)
            .then(() => dialog.success(i18n.t('settings.settingsSavedSuccess')))
            .catch(() => dialog.error(i18n.t('settings.settingsSaveFailed')));
        },
        onError: () => {
          void dialog.error(t('settings.settingsSaveFailed'));
        },
      },
    );
  };

  const onDiscard = () => setLang(serverLang);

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
