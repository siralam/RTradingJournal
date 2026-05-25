import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useUserSettings,
  useUpdateUserSettings,
  useAuthProfile,
} from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import { Input } from '../../ds-primitives/input';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { Field, FieldDivider } from '../Field';
import { SettingsShimmer } from '../../LoadingShimmers';
import { ApiError } from '../../../utils/api';
import { computeInitials } from './computeInitials';

/**
 * Backend `displayName` constraints are mirrored in the UI:
 *   - max 50 chars (enforced by the HTML input)
 *   - control / zero-width / bidi chars rejected server-side (we don't
 *     re-implement the regex client-side — a paste that includes them will
 *     surface as an error toast on save)
 *
 * An empty input means "clear my custom name, use the email-prefix
 * fallback" — we send `displayName: null` so the backend re-resolves.
 */
const DISPLAY_NAME_MAX_LENGTH = 50;

export function ProfilePanel() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const settingsQuery = useUserSettings();
  const profileQuery = useAuthProfile();
  const updateSettings = useUpdateUserSettings();

  const serverName = settingsQuery.data?.displayName ?? '';
  const [name, setName] = useState<string>(serverName);

  const dirty = !!settingsQuery.data && name !== serverName;
  useEffect(() => {
    if (!dirty) setName(serverName);
  }, [serverName, dirty]);

  if (
    settingsQuery.isLoading ||
    profileQuery.isLoading ||
    !settingsQuery.data ||
    !profileQuery.data
  ) {
    return <SettingsShimmer />;
  }

  const email = profileQuery.data.email;
  // When the user has cleared the input but not yet saved, prefer the empty
  // state — showing the old server name would contradict their stated intent.
  const previewName = dirty ? name : serverName;
  const initials = computeInitials(previewName);

  const onSave = () => {
    const trimmed = name.trim();
    updateSettings.mutate(
      { displayName: trimmed === '' ? null : trimmed },
      {
        onSuccess: (updated) => {
          // Sync local state to whatever the server resolved to. Without this,
          // clearing the input ("send null → server re-derives to email-prefix")
          // would leave the panel permanently dirty because `name === ''` while
          // `serverName === 'alice'`.
          setName(updated.displayName);
          void dialog.success(t('settings.settingsSavedSuccess'));
        },
        onError: (err) => {
          // Surface the backend's validation message when available
          // (e.g. control / zero-width / bidi character rejection) — falling
          // back to the generic save-failed copy for transport errors.
          const message =
            err instanceof ApiError && err.message
              ? err.message
              : t('settings.settingsSaveFailed');
          void dialog.error(message);
        },
      },
    );
  };

  const onDiscard = () => setName(serverName);

  return (
    <PanelLayout
      title={t('settings.navProfile')}
      sub={t('settings.profilePanelSub')}
      dirty={dirty}
      saving={updateSettings.isPending}
      onSave={onSave}
      onDiscard={onDiscard}
    >
      <PanelCard>
        <div className="flex items-center gap-4">
          <div
            aria-hidden
            className="w-16 h-16 shrink-0 rounded-full bg-primary-soft text-primary inline-flex items-center justify-center text-xl font-semibold tracking-tight"
          >
            {initials}
          </div>
          <div className="min-w-0">
            <div className="truncate text-base font-medium text-fg">
              {previewName || t('settings.profileUnnamed')}
            </div>
            <div className="truncate text-xs text-fg-muted">{email}</div>
          </div>
        </div>
      </PanelCard>

      <PanelCard>
        <Field
          label={t('settings.displayName')}
          htmlFor="settings-display-name"
          hint={t('settings.displayNameHint')}
        >
          <Input
            id="settings-display-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={DISPLAY_NAME_MAX_LENGTH}
            placeholder={t('settings.displayNamePlaceholder')}
            autoComplete="nickname"
          />
        </Field>

        <FieldDivider />

        <Field
          label={t('settings.email')}
          htmlFor="settings-email"
          hint={t('settings.emailHint')}
        >
          <Input id="settings-email" value={email} disabled readOnly />
        </Field>
      </PanelCard>
    </PanelLayout>
  );
}
