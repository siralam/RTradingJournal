import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { useUserSettings } from '../../hooks';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../ds-primitives/tabs';
import { ErrorState } from '../ErrorState';
import { errorReferenceCode } from '../../utils/api';
import { UsersTab } from './UsersTab';
import { RolesTab } from './RolesTab';
import { AiUsageTab } from './AiUsageTab';
import { AnnounceTab } from './AnnounceTab';

/**
 * The admin panel (`/admin`). The `isAdmin` gate here is COSMETIC — every
 * `/admin/*` API call is guarded server-side (404 for non-admins); this shell
 * just avoids rendering a page of failing requests for a curious visitor.
 */
export function AdminPage() {
  const { t } = useTranslation();
  const settingsQuery = useUserSettings(true);

  if (settingsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-7 w-40 rounded bg-surface-sunken animate-pulse" />
        <div className="h-64 rounded-xl bg-surface-sunken animate-pulse" />
      </div>
    );
  }
  // A failed settings read means adminness is UNKNOWN — show the error (with
  // retry) rather than rendering a panel whose every request would 404.
  if (settingsQuery.isError) {
    return (
      <ErrorState
        onRetry={() => settingsQuery.refetch()}
        code={errorReferenceCode(settingsQuery.error)}
      />
    );
  }
  if (settingsQuery.data && !settingsQuery.data.isAdmin) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex items-center gap-2.5">
        <ShieldCheck className="w-5 h-5 text-primary" />
        <h1 className="text-xl font-bold tracking-tight text-fg">
          {t('admin.title')}
        </h1>
      </div>

      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">{t('admin.tabUsers')}</TabsTrigger>
          <TabsTrigger value="roles">{t('admin.tabRoles')}</TabsTrigger>
          <TabsTrigger value="ai-usage">{t('admin.tabAiUsage')}</TabsTrigger>
          <TabsTrigger value="announce">{t('admin.tabAnnounce')}</TabsTrigger>
        </TabsList>
        <TabsContent value="users" className="mt-4">
          <UsersTab />
        </TabsContent>
        <TabsContent value="roles" className="mt-4">
          <RolesTab />
        </TabsContent>
        <TabsContent value="ai-usage" className="mt-4">
          <AiUsageTab />
        </TabsContent>
        <TabsContent value="announce" className="mt-4">
          <AnnounceTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
