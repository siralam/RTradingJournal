import { useTranslation } from 'react-i18next';
import { StubPanel } from './StubPanel';

export function PasswordPanel() {
  const { t } = useTranslation();
  return (
    <StubPanel
      title={t('settings.navPassword')}
      sub={t('settings.passwordPanelSub')}
    />
  );
}
