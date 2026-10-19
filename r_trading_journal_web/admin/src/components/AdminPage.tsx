import { useTranslation } from 'react-i18next';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { useUserSettings } from '@/hooks';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ds-primitives/tabs';
import { ErrorState } from '@/components/ErrorState';
import { errorReferenceCode } from '@/utils/api';
import { UsersTab } from './UsersTab';
import { RolesTab } from './RolesTab';
import { AiUsageTab } from './AiUsageTab';
import { AnnounceTab } from './AnnounceTab';
import { SupportTab } from './SupportTab';
import { RoadmapTab } from './RoadmapTab';
import { DataHealthTab } from './DataHealthTab';

/**
 * The admin panel (the admin app's single screen). The `isAdmin` gate here
 * is COSMETIC — every `/admin/*` API call is guarded server-side (404 for
 * non-admins); this shell just avoids rendering a page of failing requests
 * for a signed-in non-admin (only reachable behind the production
 * knock-gate anyway, ADR-52).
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
  // No user-app "home" exists on this origin, so a non-admin gets a plain
  // dead-end screen instead of a redirect.
  if (settingsQuery.data && !settingsQuery.data.isAdmin) {
    return (
      <div className="py-16 flex flex-col items-center text-center gap-2">
        <ShieldOff className="w-8 h-8 text-fg-muted" />
        <p className="text-sm font-medium text-fg">
          {t('admin.notAdminTitle')}
        </p>
        <p className="text-sm text-fg-muted">{t('admin.notAdminBody')}</p>
      </div>
    );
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
        {/* Seven tabs do not fit a narrow phone; scroll the strip rather
            than letting it push the page into horizontal scroll. */}
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="users">{t('admin.tabUsers')}</TabsTrigger>
          <TabsTrigger value="roles">{t('admin.tabRoles')}</TabsTrigger>
          <TabsTrigger value="ai-usage">{t('admin.tabAiUsage')}</TabsTrigger>
          <TabsTrigger value="announce">{t('admin.tabAnnounce')}</TabsTrigger>
          <TabsTrigger value="support">{t('admin.tabSupport')}</TabsTrigger>
          <TabsTrigger value="roadmap">{t('admin.tabRoadmap')}</TabsTrigger>
          <TabsTrigger value="data-health">
            {t('admin.tabDataHealth')}
          </TabsTrigger>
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
        <TabsContent value="support" className="mt-4">
          <SupportTab />
        </TabsContent>
        <TabsContent value="roadmap" className="mt-4">
          <RoadmapTab />
        </TabsContent>
        <TabsContent value="data-health" className="mt-4">
          <DataHealthTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
