import { useTranslation } from 'react-i18next';
import { Button } from '../ds-primitives/button';

interface SettingsSaveBarProps {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** Override the primary button label (e.g. "Update password"). */
  primaryLabel?: string;
}

export function SettingsSaveBar({
  dirty,
  saving,
  onSave,
  onDiscard,
  primaryLabel,
}: SettingsSaveBarProps) {
  const { t } = useTranslation();
  return (
    <div className="mt-5 flex items-center justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3 shadow-sm">
      <div className="text-xs text-fg-muted">
        {dirty
          ? t('settings.saveBarUnsavedHint')
          : t('settings.saveBarSavedHint')}
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={onDiscard}
          disabled={!dirty || saving}
        >
          {t('common.discard')}
        </Button>
        <Button type="button" onClick={onSave} disabled={!dirty || saving}>
          {saving
            ? t('common.saving')
            : (primaryLabel ?? t('settings.saveChanges'))}
        </Button>
      </div>
    </div>
  );
}
