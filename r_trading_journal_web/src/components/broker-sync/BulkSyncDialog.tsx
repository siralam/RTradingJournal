import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from 'date-fns';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { partsInZone, shiftDay, todayUtcDay } from '@rtj/shared';
import {
  FUTU_MAX_BULK_YEARS,
  FUTU_MAX_CHUNK_DAYS,
  IBKR_DEFAULT_REPORT_TIMEZONE,
  IBKR_FLEX_MAX_CHUNK_DAYS,
  IBKR_MAX_BULK_YEARS,
  type BrokerProvider,
  type BrokerSyncRun,
} from '../../utils/api';
import { useTriggerBrokerSync } from '../../hooks';
import { AnnouncementBanner } from '../ds';
import { Button } from '../ds-primitives/button';
import { DateTimePicker } from '../ds-primitives/date-time-picker';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ds-primitives/dialog';
import { Label } from '../ds-primitives/label';
import { BrokerBadge } from './BrokerIcons';
import {
  formatUnsupportedBreakdown,
  resolveBrokerSyncErrorCodeText,
  resolveBrokerSyncErrorMessage,
} from './brokerSyncFormat';

export interface BulkSyncDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: BrokerProvider;
  mode?: 'firstSync' | 'bulkRange';
  runs: BrokerSyncRun[];
  latestRun: BrokerSyncRun | null;
  hasRunningRun: boolean;
  onStarted?: () => void;
}

function getProviderBulkLimits(provider: BrokerProvider) {
  if (provider === 'FUTU') {
    return {
      maxYears: FUTU_MAX_BULK_YEARS,
      chunkDays: FUTU_MAX_CHUNK_DAYS,
      nameKey: 'brokerSync.brokers.futu.name',
    };
  }
  return {
    maxYears: IBKR_MAX_BULK_YEARS,
    chunkDays: IBKR_FLEX_MAX_CHUNK_DAYS,
    nameKey: 'brokerSync.brokers.ibkr.name',
  };
}

function parseUtcIsoDayToLocalDate(isoDay: string): Date {
  const [y, m, d] = isoDay.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function earliestAllowedUtcDay(now: Date, maxYears: number): string {
  return new Date(
    Date.UTC(
      now.getUTCFullYear() - maxYears,
      now.getUTCMonth(),
      now.getUTCDate(),
    ),
  )
    .toISOString()
    .slice(0, 10);
}

function getDefaultToIsoDay(provider: BrokerProvider, now: Date): string {
  if (provider === 'IBKR') {
    const ny = partsInZone(now, IBKR_DEFAULT_REPORT_TIMEZONE);
    const nyToday = `${String(ny.year).padStart(4, '0')}-${String(ny.month).padStart(2, '0')}-${String(ny.day).padStart(2, '0')}`;
    const candidate = shiftDay(nyToday, -1);
    const weekday = new Date(`${candidate}T00:00:00.000Z`).getUTCDay();
    if (weekday === 0) return shiftDay(candidate, -2);
    if (weekday === 6) return shiftDay(candidate, -1);
    return candidate;
  }
  return todayUtcDay(now);
}

function BulkSyncDialogBody({
  onOpenChange,
  provider,
  mode = 'bulkRange',
  runs,
  latestRun,
  hasRunningRun,
  onStarted,
}: Omit<BulkSyncDialogProps, 'open'>) {
  const { t } = useTranslation();
  const triggerSync = useTriggerBrokerSync(provider);
  const limits = getProviderBulkLimits(provider);
  const brokerName = t(limits.nameKey);
  const isFirstSync = mode === 'firstSync';

  const [fromDate, setFromDate] = useState<Date | null>(() => {
    const now = new Date();
    if (isFirstSync) {
      return parseUtcIsoDayToLocalDate(
        earliestAllowedUtcDay(now, limits.maxYears),
      );
    }
    const defaultTo = getDefaultToIsoDay(provider, now);
    return parseUtcIsoDayToLocalDate(shiftDay(defaultTo, -29));
  });
  const [toDate, setToDate] = useState<Date | null>(() =>
    parseUtcIsoDayToLocalDate(getDefaultToIsoDay(provider, new Date())),
  );
  const [fromInvalid, setFromInvalid] = useState(false);
  const [toInvalid, setToInvalid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  const applyPreset = (preset: '7d' | '30d' | 'ytd' | 'max') => {
    const now = new Date();
    const defaultTo = getDefaultToIsoDay(provider, now);
    const minFrom = earliestAllowedUtcDay(now, limits.maxYears);
    let rawFrom: string;
    if (preset === '7d') {
      rawFrom = shiftDay(defaultTo, -6);
    } else if (preset === '30d') {
      rawFrom = shiftDay(defaultTo, -29);
    } else if (preset === 'ytd') {
      rawFrom = `${defaultTo.slice(0, 4)}-01-01`;
    } else {
      rawFrom = minFrom;
    }
    const clampedFrom = rawFrom < minFrom ? minFrom : rawFrom;
    setFromDate(
      parseUtcIsoDayToLocalDate(
        clampedFrom <= defaultTo ? clampedFrom : defaultTo,
      ),
    );
    setToDate(parseUtcIsoDayToLocalDate(defaultTo));
    setFromInvalid(false);
    setToInvalid(false);
    setError(null);
  };

  const activeRun = activeRunId
    ? latestRun?.id === activeRunId
      ? latestRun
      : (runs.find((r) => r.id === activeRunId) ?? null)
    : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (fromInvalid || toInvalid || !fromDate || !toDate) {
      setError(t('brokerSync.bulkSyncDialog.invalidRange'));
      return;
    }

    const fromIso = format(fromDate, 'yyyy-MM-dd');
    const toIso = format(toDate, 'yyyy-MM-dd');
    const now = new Date();
    const today = todayUtcDay(now);
    const minFrom = earliestAllowedUtcDay(now, limits.maxYears);

    if (fromIso > toIso || toIso > today) {
      setError(t('brokerSync.bulkSyncDialog.invalidRange'));
      return;
    }
    if (fromIso < minFrom) {
      setError(
        t('brokerSync.bulkSyncDialog.rangeTooLong', {
          years: limits.maxYears,
          minFrom,
        }),
      );
      return;
    }

    try {
      const run = await triggerSync.mutateAsync({
        fromDate: fromIso,
        toDate: toIso,
      });
      setActiveRunId(run.id);
      onStarted?.();
    } catch (err) {
      setError(resolveBrokerSyncErrorMessage(err, t, provider));
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <AnnouncementBanner tone="info" toneLabel={t('a11y.bannerTone.info')}>
        {t('brokerSync.bulkSyncDialog.chunkNote', {
          broker: brokerName,
          years: limits.maxYears,
          chunkDays: limits.chunkDays,
        })}
      </AnnouncementBanner>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={triggerSync.isPending || hasRunningRun}
          onClick={() => applyPreset('7d')}
        >
          {t('brokerSync.bulkSyncDialog.preset7d')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={triggerSync.isPending || hasRunningRun}
          onClick={() => applyPreset('30d')}
        >
          {t('brokerSync.bulkSyncDialog.preset30d')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={triggerSync.isPending || hasRunningRun}
          onClick={() => applyPreset('ytd')}
        >
          {t('brokerSync.bulkSyncDialog.presetYtd')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={triggerSync.isPending || hasRunningRun}
          onClick={() => applyPreset('max')}
        >
          {t('brokerSync.bulkSyncDialog.presetMax', { years: limits.maxYears })}
        </Button>
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>{t('brokerSync.bulkSyncDialog.fromDate')}</Label>
            <DateTimePicker
              value={fromDate}
              onChange={setFromDate}
              onInvalidChange={setFromInvalid}
              disabled={triggerSync.isPending || hasRunningRun}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{t('brokerSync.bulkSyncDialog.toDate')}</Label>
            <DateTimePicker
              value={toDate}
              onChange={setToDate}
              onInvalidChange={setToInvalid}
              disabled={triggerSync.isPending || hasRunningRun}
            />
          </div>
        </div>
        {provider === 'IBKR' && (
          <p className="text-xs text-fg-muted">
            {t('brokerSync.bulkSyncDialog.ibkrEodNote')}
          </p>
        )}
      </div>

      {error && (
        <AnnouncementBanner
          tone="danger"
          toneLabel={t('a11y.bannerTone.danger')}
        >
          {error}
        </AnnouncementBanner>
      )}

      {activeRun && activeRun.status === 'RUNNING' && (
        <div
          role="status"
          className="rounded-lg border border-border bg-surface-sunken/60 p-3 flex items-start gap-2.5 text-sm"
        >
          <Loader2 className="w-4 h-4 shrink-0 animate-spin text-primary mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold text-fg">
              {t('brokerSync.bulkSyncDialog.runningTitle')}
            </div>
            <p className="text-xs text-fg-muted">
              {t('brokerSync.bulkSyncDialog.runningDesc', {
                broker: brokerName,
                from: activeRun.fromDate,
                to: activeRun.toDate,
              })}
            </p>
          </div>
        </div>
      )}

      {activeRun && activeRun.status === 'COMPLETED' && (
        <div
          role="status"
          className="rounded-lg border border-border bg-surface-sunken/60 p-3 flex items-start gap-2.5 text-sm"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-success mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold text-fg">
              {t('brokerSync.bulkSyncDialog.completedTitle')}
            </div>
            <p className="text-xs text-fg-muted">
              {(activeRun.autoApprovedCount ?? 0) > 0
                ? t(
                    'brokerSync.bulkSyncDialog.completedSummaryWithAutoApproved',
                    {
                      autoApproved: activeRun.autoApprovedCount,
                      staged: activeRun.stagedCount ?? '—',
                      duplicates: activeRun.duplicateCount ?? '—',
                      unsupported: activeRun.unsupportedCount ?? '—',
                    },
                  )
                : t('brokerSync.bulkSyncDialog.completedSummary', {
                    staged: activeRun.stagedCount ?? '—',
                    duplicates: activeRun.duplicateCount ?? '—',
                    unsupported: activeRun.unsupportedCount ?? '—',
                  })}
            </p>
            {activeRun.unsupportedBreakdown &&
              Object.keys(activeRun.unsupportedBreakdown).length > 0 && (
                <p className="text-xs text-fg-muted">
                  {formatUnsupportedBreakdown(activeRun.unsupportedBreakdown)}
                </p>
              )}
          </div>
        </div>
      )}

      {activeRun && activeRun.status === 'FAILED' && (
        <div
          role="alert"
          className="rounded-lg border border-border bg-surface-sunken/60 p-3 flex items-start gap-2.5 text-sm"
        >
          <XCircle className="w-4 h-4 shrink-0 text-destructive mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold text-fg">
              {t('brokerSync.bulkSyncDialog.failedTitle')}
            </div>
            <p className="text-xs text-destructive">
              {resolveBrokerSyncErrorCodeText(activeRun.errorCode, t, provider)}
            </p>
            {activeRun.errorDetail && (
              <p className="text-[11px] text-fg-muted break-words">
                {activeRun.errorDetail}
              </p>
            )}
          </div>
        </div>
      )}

      <DialogFooter className="gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={() => onOpenChange(false)}
        >
          {t('common.close')}
        </Button>
        <Button type="submit" disabled={triggerSync.isPending || hasRunningRun}>
          {triggerSync.isPending ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {t('brokerSync.bulkSyncDialog.starting')}
            </>
          ) : isFirstSync ? (
            t('brokerSync.firstSyncDialog.submit')
          ) : (
            t('brokerSync.bulkSyncDialog.submit')
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function BulkSyncDialog({
  open,
  onOpenChange,
  provider,
  mode = 'bulkRange',
  runs,
  latestRun,
  hasRunningRun,
  onStarted,
}: BulkSyncDialogProps) {
  const { t } = useTranslation();
  const brokerName = t(getProviderBulkLimits(provider).nameKey);
  const isFirstSync = mode === 'firstSync';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-start gap-3">
            <BrokerBadge provider={provider} size="sm" />
            <div className="space-y-1">
              <DialogTitle>
                {t(
                  isFirstSync
                    ? 'brokerSync.firstSyncDialog.title'
                    : 'brokerSync.bulkSyncDialog.title',
                )}
              </DialogTitle>
              <DialogDescription>
                {t(
                  isFirstSync
                    ? 'brokerSync.firstSyncDialog.description'
                    : 'brokerSync.bulkSyncDialog.description',
                  {
                    broker: brokerName,
                  },
                )}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        {open && (
          <BulkSyncDialogBody
            key={`${provider}-${mode}`}
            onOpenChange={onOpenChange}
            provider={provider}
            mode={mode}
            runs={runs}
            latestRun={latestRun}
            hasRunningRun={hasRunningRun}
            onStarted={onStarted}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
