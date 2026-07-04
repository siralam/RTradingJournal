import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, Users, X } from 'lucide-react';
import { useUserTimezone } from '@/hooks';
import { useAdminUsers } from '../useAdmin';
import { AdminUserListItem } from '../types';
import { Input } from '@/components/ds-primitives/input';
import { Badge } from '@/components/ds-primitives/badge';
import { Card } from '@/components/ds';
import { DataPagination } from '@/components/DataPagination';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/EmptyState';
import { errorReferenceCode } from '@/utils/api';
import { formatDate } from '@/utils/datetime';
import { isExpired } from './adminTime';
import { UserDetailDialog } from './UserDetailDialog';

const SEARCH_DEBOUNCE_MS = 300;
const DEFAULT_PAGE_SIZE = 25;

function RoleBadges({ roles }: { roles: AdminUserListItem['roles'] }) {
  const { t } = useTranslation();
  if (roles.length === 0) {
    return <span className="text-fg-muted text-xs">{t('admin.noRoles')}</span>;
  }
  return (
    <div className="flex flex-wrap gap-1">
      {roles.map((r) => (
        <Badge
          key={r.roleId}
          variant={isExpired(r.expiresAt) ? 'outline' : 'secondary'}
          className={isExpired(r.expiresAt) ? 'line-through opacity-60' : ''}
        >
          {r.label ?? r.name}
        </Badge>
      ))}
    </div>
  );
}

export function UsersTab() {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  // Debounced search → query (no request per keystroke); new search resets
  // the page (the old page number is meaningless against a new result set).
  useEffect(() => {
    const handle = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [searchInput]);

  const usersQuery = useAdminUsers({ page, pageSize, search: searchQuery });
  const users = usersQuery.data?.data ?? [];
  const pagination = usersQuery.data?.pagination;

  return (
    <div className="space-y-3">
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted pointer-events-none" />
        <Input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder={t('admin.searchPlaceholder')}
          className="pl-9 pr-8"
          aria-label={t('admin.searchPlaceholder')}
        />
        {searchInput && (
          <button
            type="button"
            aria-label={t('common.clear')}
            onClick={() => setSearchInput('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {usersQuery.isError ? (
        <ErrorState
          onRetry={() => usersQuery.refetch()}
          code={errorReferenceCode(usersQuery.error)}
        />
      ) : usersQuery.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }, (_, i) => (
            <div
              key={i}
              className="h-14 rounded-lg bg-surface-sunken animate-pulse"
            />
          ))}
        </div>
      ) : users.length === 0 ? (
        <EmptyState
          icon={Users}
          title={t('admin.noUsersTitle')}
          description={
            searchQuery ? t('admin.noUsersSearchDesc') : t('admin.noUsersDesc')
          }
        />
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('admin.colUser')}</th>
                  <th style={{ width: 130 }}>{t('admin.colSignedUp')}</th>
                  <th>{t('admin.colRoles')}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr
                    key={u.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedUserId(u.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedUserId(u.id);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    <td>
                      <div className="font-medium text-fg">{u.name}</div>
                      <div className="text-xs text-fg-muted">{u.email}</div>
                    </td>
                    <td className="text-fg-muted">
                      {formatDate(u.createdAt, tz)}
                    </td>
                    <td>
                      <RoleBadges roles={u.roles} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2">
            {users.map((u) => (
              <Card
                key={u.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedUserId(u.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedUserId(u.id);
                  }
                }}
                className="cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-fg truncate">{u.name}</div>
                    <div className="text-xs text-fg-muted truncate">
                      {u.email}
                    </div>
                  </div>
                  <div className="text-xs text-fg-muted shrink-0">
                    {formatDate(u.createdAt, tz)}
                  </div>
                </div>
                <div className="mt-2">
                  <RoleBadges roles={u.roles} />
                </div>
              </Card>
            ))}
          </div>

          {pagination && (
            <DataPagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.totalItems}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
              isLoading={usersQuery.isFetching}
            />
          )}
        </>
      )}

      <UserDetailDialog
        userId={selectedUserId}
        onClose={() => setSelectedUserId(null)}
      />
    </div>
  );
}
