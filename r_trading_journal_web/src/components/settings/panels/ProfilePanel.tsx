import { useTranslation } from 'react-i18next';
import { StubPanel } from './StubPanel';

export function ProfilePanel() {
  const { t } = useTranslation();
  return (
    <StubPanel
      title={t('settings.navProfile')}
      sub={t('settings.profilePanelSub')}
    />
  );
}
