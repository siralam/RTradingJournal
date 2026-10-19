import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { endOfDay } from 'date-fns';
import {
  CalendarClock,
  KeyRound,
  Lock,
  LogOut,
  RotateCcw,
  X,
} from 'lucide-react';
import { useAuthProfile, useUserTimezone } from '@/hooks';
import {
  useAdminRoles,
  useAdminUserDetail,
  useAssignAdminRole,
  useResetAdminUserAiUsage,
  useSignOutAdminUserSessions,
  useUnassignAdminRole,
  useUnlockAdminUser,
} from '../useAdmin';
import { AdminUserDetail, AdminUserRole } from '../types';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ds-primitives/dialog';
import { Button } from '@/components/ds-primitives/button';
import { Badge } from '@/components/ds-primitives/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ds-primitives/select';
import { DateTimePicker } from '@/components/ds-primitives/date-time-picker';
import { SectionLabel } from '@/components/ds';
import { ErrorState } from '@/components/ErrorState';
import { errorReferenceCode } from '@/utils/api';
import { formatCurrency } from '@/utils/decimal';
import { formatDate, formatDateTime } from '@/utils/datetime';
import { useDialog } from '@/components/DialogProvider';
import { useMasking } from '@/masking-context';
import { isExpired, isLockedNow } from './adminTime';

interface UserDetailDialogProps {
  /** Null = closed. */
  userId: string | null;
  onClose: () => void;
}

function RoleRow({
  role,
  onUnassign,
  unassigning,
  tz,
}: {
  role: AdminUserRole;
  onUnassign: () => void;
  unassigning: boolean;
  tz: string;
}) {
  const { t } = useTranslation();
  const expired = isExpired(role.expiresAt);
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-border last:border-b-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <Badge variant={expired ? 'outline' : 'secondary'}>
            {role.label ?? role.name}
          </Badge>
          {expired && (
            <span className="text-xs text-destructive">
              {t('admin.roleExpired')}
            </span>
          )}
        </div>
        <div className="text-xs text-fg-muted mt-1">
          {t('admin.grantedOn', { date: formatDate(role.grantedAt, tz) })}
          {role.expiresAt
            ? ` · ${t('admin.expiresOn', { date: formatDateTime(role.expiresAt, tz) })}`
            : ` · ${t('admin.neverExpires')}`}
        </div>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={onUnassign}
        disabled={unassigning}
        aria-label={t('admin.unassignRole')}
        className="text-fg-muted hover:text-destructive shrink-0"
      >
        <X className="w-4 h-4" />
      </Button>
    </div>
  );
}

function DetailBody({
  detail,
  onClose,
}: {
  detail: AdminUserDetail;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const dialog = useDialog();
  const { mask } = useMasking();
  const profileQuery = useAuthProfile();

  const rolesQuery = useAdminRoles(true);
  const assignRole = useAssignAdminRole();
  const unassignRole = useUnassignAdminRole();
  const unlockUser = useUnlockAdminUser();
  const signOutSessions = useSignOutAdminUserSessions();
  const resetAiUsage = useResetAdminUserAiUsage();

  const [assignRoleId, setAssignRoleId] = useState('');
  const [assignExpiry, setAssignExpiry] = useState<Date | null>(null);

  const heldRoleIds = new Set(detail.roles.map((r) => r.roleId));
  const assignableRoles = (rolesQuery.data ?? []).filter(
    (r) => !heldRoleIds.has(r.id),
  );

  const isLocked = isLockedNow(detail.lockedUntil);
  const isSelf = profileQuery.data?.id === detail.id;

  const providers: string[] = [
    ...(detail.hasPassword ? [t('admin.providerPassword')] : []),
    ...detail.identityProviders.map((p) =>
      p === 'google' ? t('admin.providerGoogle') : p,
    ),
  ];

  const handleAssign = async () => {
    if (!assignRoleId) return;
    try {
      // The picker returns local MIDNIGHT of the chosen day; the intent of
      // "expires on D" is that D is still included (and picking today must
      // not produce an already-past instant the backend rejects) — so the
      // grant expires at the END of the chosen day, admin-local.
      await assignRole.mutateAsync({
        userId: detail.id,
        roleId: assignRoleId,
        expiresAt: assignExpiry ? endOfDay(assignExpiry).toISOString() : null,
      });
      setAssignRoleId('');
      setAssignExpiry(null);
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  const handleUnassign = async (role: AdminUserRole) => {
    const confirmed = await dialog.confirm(
      t('admin.unassignConfirm', {
        role: role.label ?? role.name,
        user: detail.email,
      }),
    );
    if (!confirmed) return;
    try {
      await unassignRole.mutateAsync({
        userId: detail.id,
        roleId: role.roleId,
      });
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  const handleUnlock = async () => {
    const confirmed = await dialog.confirm(
      t('admin.unlockConfirm', { user: detail.email }),
    );
    if (!confirmed) return;
    try {
      await unlockUser.mutateAsync(detail.id);
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  const handleSignOutSessions = async () => {
    const confirmed = await dialog.confirm(
      isSelf
        ? t('admin.signOutSessionsSelfConfirm')
        : t('admin.signOutSessionsConfirm', { user: detail.email }),
    );
    if (!confirmed) return;
    try {
      await signOutSessions.mutateAsync(detail.id);
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  const handleResetAiUsage = async () => {
    const confirmed = await dialog.confirm(
      t('admin.resetAiUsageConfirm', { user: detail.email }),
    );
    if (!confirmed) return;
    try {
      await resetAiUsage.mutateAsync(detail.id);
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  return (
    <div className="space-y-5">
      {/* Account */}
      <section>
        <SectionLabel>{t('admin.sectionAccount')}</SectionLabel>
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
          <div>
            <div className="text-xs text-fg-muted">{t('admin.fieldName')}</div>
            <div className="text-fg">{detail.name}</div>
          </div>
          <div>
            <div className="text-xs text-fg-muted">{t('admin.fieldEmail')}</div>
            <div className="text-fg break-all">{detail.email}</div>
          </div>
          <div>
            <div className="text-xs text-fg-muted">
              {t('admin.fieldSignedUp')}
            </div>
            <div className="text-fg">
              {formatDateTime(detail.createdAt, tz)}
            </div>
          </div>
          <div>
            <div className="text-xs text-fg-muted">
              {t('admin.fieldProviders')}
            </div>
            <div className="flex flex-wrap gap-1 mt-0.5">
              {providers.length > 0 ? (
                providers.map((p) => (
                  <Badge key={p} variant="outline">
                    {p}
                  </Badge>
                ))
              ) : (
                <span className="text-fg-muted">—</span>
              )}
            </div>
          </div>
        </div>

        {isLocked && detail.lockedUntil && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2">
            <div className="flex items-center gap-2 text-sm text-destructive">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                {t('admin.lockedUntil', {
                  date: formatDateTime(detail.lockedUntil, tz),
                })}
              </span>
            </div>
            <Button
              variant="neutral"
              size="sm"
              onClick={handleUnlock}
              disabled={unlockUser.isPending}
            >
              <KeyRound className="w-3.5 h-3.5 mr-1.5" />
              {t('admin.unlock')}
            </Button>
          </div>
        )}
      </section>

      {/* Roles */}
      <section>
        <SectionLabel>{t('admin.sectionRoles')}</SectionLabel>
        <div className="mt-1">
          {detail.roles.length === 0 ? (
            <div className="text-sm text-fg-muted py-2">
              {t('admin.noRoles')}
            </div>
          ) : (
            detail.roles.map((r) => (
              <RoleRow
                key={r.roleId}
                role={r}
                tz={tz}
                onUnassign={() => handleUnassign(r)}
                unassigning={unassignRole.isPending}
              />
            ))
          )}
        </div>
        {detail.trialEndsAt && (
          <div className="mt-2 flex items-center gap-2 text-xs text-fg-muted">
            <CalendarClock className="w-3.5 h-3.5" />
            {t('admin.trialEnds', {
              date: formatDateTime(detail.trialEndsAt, tz),
            })}
          </div>
        )}

        <div className="mt-3 flex flex-col sm:flex-row gap-2">
          <Select value={assignRoleId} onValueChange={setAssignRoleId}>
            <SelectTrigger className="sm:w-44">
              <SelectValue placeholder={t('admin.selectRole')} />
            </SelectTrigger>
            <SelectContent>
              {assignableRoles.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.label ?? r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DateTimePicker
            value={assignExpiry}
            onChange={setAssignExpiry}
            placeholder={t('admin.expiryPlaceholder')}
            className="sm:w-48"
          />
          <Button
            onClick={handleAssign}
            disabled={!assignRoleId || assignRole.isPending}
          >
            {t('admin.assign')}
          </Button>
        </div>
        <p className="mt-1.5 text-xs text-fg-muted">{t('admin.expiryHint')}</p>
      </section>

      {/* AI usage */}
      <section>
        <SectionLabel>{t('admin.sectionAiUsage')}</SectionLabel>
        <div className="mt-2 flex items-center justify-between gap-3">
          <div className="text-sm text-fg">
            {t('admin.aiSpentOfCap', {
              spent: mask(formatCurrency(detail.aiUsage.spentUsd, 'USD')),
              cap: mask(formatCurrency(detail.aiUsage.capUsd, 'USD')),
              month: detail.aiUsage.periodMonth,
            })}
          </div>
          <Button
            variant="neutral"
            size="sm"
            onClick={handleResetAiUsage}
            disabled={resetAiUsage.isPending}
          >
            <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
            {t('admin.resetAiUsage')}
          </Button>
        </div>
      </section>

      {/* Danger zone */}
      <section>
        <SectionLabel>{t('admin.sectionDanger')}</SectionLabel>
        <div className="mt-2">
          <Button
            variant="destructive"
            size="sm"
            onClick={handleSignOutSessions}
            disabled={signOutSessions.isPending}
          >
            <LogOut className="w-3.5 h-3.5 mr-1.5" />
            {isSelf
              ? t('admin.signOutSessionsSelf')
              : t('admin.signOutSessions')}
          </Button>
        </div>
      </section>

      <div className="flex justify-end">
        <Button variant="neutral" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
    </div>
  );
}

export function UserDetailDialog({ userId, onClose }: UserDetailDialogProps) {
  const { t } = useTranslation();
  const detailQuery = useAdminUserDetail(userId);

  return (
    <Dialog open={userId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('admin.userDetailTitle')}</DialogTitle>
        </DialogHeader>
        {detailQuery.isError ? (
          <ErrorState
            onRetry={() => detailQuery.refetch()}
            code={errorReferenceCode(detailQuery.error)}
            inTable
          />
        ) : detailQuery.data ? (
          <DetailBody detail={detailQuery.data} onClose={onClose} />
        ) : (
          <div className="space-y-3">
            {Array.from({ length: 4 }, (_, i) => (
              <div
                key={i}
                className="h-12 rounded-lg bg-surface-sunken animate-pulse"
              />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
