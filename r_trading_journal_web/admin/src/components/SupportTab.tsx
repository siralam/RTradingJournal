import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LifeBuoy, Paperclip } from 'lucide-react';
import { useUserTimezone } from '@/hooks';
import { useAdminSupportRequests } from '../useAdmin';
import type {
  AdminSupportRequestListItem,
  SupportRequestCategory,
  SupportRequestType,
} from '../types';
import { Badge } from '@/components/ds-primitives/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ds-primitives/select';
import { Card } from '@/components/ds';
import { DataPagination } from '@/components/DataPagination';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/EmptyState';
import { errorReferenceCode } from '@/utils/api';
import { formatDate } from '@/utils/datetime';
import { SupportRequestDialog } from './SupportRequestDialog';

const DEFAULT_PAGE_SIZE = 25;
const ALL = 'ALL';

/**
 * Filter options, derived from a Record keyed by the union so that a value
 * added to the union in `../types` but not listed here is a COMPILE error,
 * rather than a silently missing filter option.
 *
 * Note what this does NOT catch: the union is hand-mirrored from the Prisma
 * enum, so adding a category in `schema.prisma` alone compiles everywhere and
 * would reach the list as a badge rendering the raw key path. That link has
 * no guard in either repo.
 */
const TYPES = Object.keys({
  HELP: null,
  FEEDBACK: null,
} satisfies Record<SupportRequestType, null>) as SupportRequestType[];

const CATEGORIES = Object.keys({
  BUG: null,
  DATA: null,
  ACCOUNT: null,
  FEATURE_REQUEST: null,
  OTHER: null,
} satisfies Record<SupportRequestCategory, null>) as SupportRequestCategory[];

/**
 * Marks whether a screenshot came with the request — including the case where
 * one was attached and could NOT be saved, which is worth seeing in the list:
 * the submitter was told, so their message may refer to an image that is not
 * there.
 */
function AttachmentMark({
  attachment,
}: {
  attachment: AdminSupportRequestListItem['attachment'];
}) {
  const { t } = useTranslation();
  if (attachment === 'NONE') return null;
  return (
    <Paperclip
      className={`inline h-3.5 w-3.5 shrink-0 ${
        attachment === 'FAILED' ? 'text-warning' : 'text-fg-muted'
      }`}
      role="img"
      // A terse label: this is announced once per affected row while
      // scanning the list. The full explanation lives in the detail banner.
      aria-label={
        attachment === 'FAILED'
          ? t('admin.supportHasFailedAttachment')
          : t('admin.supportHasAttachment')
      }
    />
  );
}

export function SupportTab() {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [type, setType] = useState<SupportRequestType | null>(null);
  const [category, setCategory] = useState<SupportRequestCategory | null>(null);
  // The id outlives the open flag on purpose — see SupportRequestDialog.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const requestsQuery = useAdminSupportRequests({
    page,
    pageSize,
    type,
    category,
  });
  const requests = requestsQuery.data?.data ?? [];
  const pagination = requestsQuery.data?.pagination;
  const isFiltered = type !== null || category !== null;

  const openDetail = (id: string) => {
    setSelectedId(id);
    setDetailOpen(true);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={type ?? ALL}
          onValueChange={(v) => {
            setType(v === ALL ? null : (v as SupportRequestType));
            setPage(1);
          }}
        >
          <SelectTrigger
            className="w-[160px]"
            aria-label={t('admin.filterType')}
          >
            <SelectValue placeholder={t('admin.filterType')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('admin.filterAll')}</SelectItem>
            {TYPES.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`support.type.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={category ?? ALL}
          onValueChange={(v) => {
            setCategory(v === ALL ? null : (v as SupportRequestCategory));
            setPage(1);
          }}
        >
          <SelectTrigger
            className="w-[180px]"
            aria-label={t('admin.filterCategory')}
          >
            <SelectValue placeholder={t('admin.filterCategory')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('admin.filterAll')}</SelectItem>
            {CATEGORIES.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`support.category.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* The filters stay mounted through the error state: a failing filter
          combination must be changeable without a reload. */}
      {requestsQuery.isError ? (
        <ErrorState
          title={t('admin.supportListErrorTitle')}
          code={errorReferenceCode(requestsQuery.error)}
          onRetry={() => void requestsQuery.refetch()}
        />
      ) : requestsQuery.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-14 animate-pulse rounded-lg bg-surface-sunken"
            />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          icon={LifeBuoy}
          title={t('admin.noSupportTitle')}
          description={
            isFiltered
              ? t('admin.noSupportFilteredDesc')
              : t('admin.noSupportDesc')
          }
        />
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('admin.colRequest')}</th>
                  <th style={{ width: 220 }}>{t('admin.colFrom')}</th>
                  <th style={{ width: 130 }}>{t('admin.colReceived')}</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr
                    key={r.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openDetail(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openDetail(r.id);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    <td>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-fg">{r.title}</span>
                        <AttachmentMark attachment={r.attachment} />
                      </div>
                      <div className="mt-1 flex items-center gap-1.5">
                        <Badge
                          variant={r.type === 'HELP' ? 'default' : 'secondary'}
                        >
                          {t(`support.type.${r.type}`)}
                        </Badge>
                        <Badge variant="outline">
                          {t(`support.category.${r.category}`)}
                        </Badge>
                      </div>
                    </td>
                    <td className="text-fg-muted">{r.userEmail}</td>
                    <td className="text-fg-muted">
                      {formatDate(r.createdAt, tz)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-2 md:hidden">
            {requests.map((r) => (
              <Card
                key={r.id}
                role="button"
                tabIndex={0}
                onClick={() => openDetail(r.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openDetail(r.id);
                  }
                }}
                className="cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium text-fg">
                      {r.title}
                    </span>
                    <AttachmentMark attachment={r.attachment} />
                  </div>
                  <span className="shrink-0 text-xs text-fg-muted">
                    {formatDate(r.createdAt, tz)}
                  </span>
                </div>
                <div className="mt-1 truncate text-xs text-fg-muted">
                  {r.userEmail}
                </div>
                <div className="mt-2 flex items-center gap-1.5">
                  <Badge variant={r.type === 'HELP' ? 'default' : 'secondary'}>
                    {t(`support.type.${r.type}`)}
                  </Badge>
                  <Badge variant="outline">
                    {t(`support.category.${r.category}`)}
                  </Badge>
                </div>
              </Card>
            ))}
          </div>

          {pagination && (
            <DataPagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              pageSize={pageSize}
              totalItems={pagination.totalItems}
              isLoading={requestsQuery.isFetching}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          )}
        </>
      )}

      <SupportRequestDialog
        requestId={selectedId}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
      />
    </div>
  );
}
