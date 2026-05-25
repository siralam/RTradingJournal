import { useTranslation } from 'react-i18next';
import { Construction } from 'lucide-react';
import { PanelCard, PanelLayout } from '../PanelLayout';

interface StubPanelProps {
  title: string;
  sub?: string;
}

/**
 * Placeholder rendered for sections whose real implementation lands in a
 * later phase of the settings revamp. Replace with the real panel when its
 * phase begins.
 */
export function StubPanel({ title, sub }: StubPanelProps) {
  const { t } = useTranslation();
  return (
    <PanelLayout title={title} sub={sub} hideSaveBar>
      <PanelCard>
        <div className="flex items-start gap-3 py-3">
          <Construction className="w-5 h-5 text-fg-muted shrink-0 mt-0.5" />
          <div>
            <div className="text-sm font-medium text-fg">
              {t('settings.stubTitle')}
            </div>
            <div className="mt-1 text-xs text-fg-muted">
              {t('settings.stubBody')}
            </div>
          </div>
        </div>
      </PanelCard>
    </PanelLayout>
  );
}
