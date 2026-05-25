import { useTranslation } from 'react-i18next';
import { StubPanel } from './StubPanel';

export function ConnectionsPanel() {
  const { t } = useTranslation();
  return (
    <StubPanel
      title={t('settings.navConnections')}
      sub={t('settings.connectionsPanelSub')}
    />
  );
}
