import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUpDown,
  Check,
  ChartLine,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { exportStamp } from '@rtj/shared';
import { useUserSettings } from '../../hooks';
import { ApiError } from '../../utils/api';
import { Button } from '../ds-primitives/button';
import { Checkbox } from '../ds-primitives/checkbox';
import { cn } from '../ds-primitives/utils';
import { Segmented, type DateRangeValue } from '../ds';
import {
  buildExport,
  EXPORT_RECORD_KINDS,
  exportOutputName,
  planExportFiles,
  saveFile,
  type ExportRecordKind,
} from './exportDownload';
import {
  performanceExportWindow,
  transactionsExportWindow,
  type ExportWindowResult,
} from './exportWindows';
import {
  ExportFieldHint,
  ExportFieldLabel,
  ExportRangeField,
  ExportSection,
} from './ExportParts';

const ALL_TIME: DateRangeValue = {
  preset: 'all',
  custom: { from: '', to: '' },
};

const KIND_LABEL_KEYS: Record<ExportRecordKind, string> = {
  transactions: 'export.typeTransactions',
  cashflows: 'export.typeCashflows',
  fxConversions: 'export.typeFxConversions',
};

/** How long "Download started" stays before the page is ready again. */
const DONE_RESET_MS = 6_000;

/**
 * `failed`: maybe a passing problem, so the button offers a retry.
 * `rateLimited` (429): wait a minute. `rejected` (400): the server refuses
 * this range, so a plain retry would fail again.
 */
type Phase =
  | 'idle'
  | 'preparing'
  | 'done'
  | 'failed'
  | 'rateLimited'
  | 'rejected';

/**
 * The Export data page (design: `Export Data.html`). The user picks what to
 * export; each picked file is one CSV request to the server, and several
 * files are zipped in the browser (`exportDownload.ts`). The date rules are
 * in `exportWindows.ts`.
 *
 * Until the user's time zone has loaded the page cannot work out the
 * transactions days or the file names, so it shows no dates and cannot be
 * submitted (never a UTC guess). If the settings fail to load, it says so.
 */
export function ExportPage() {
  const { t, i18n } = useTranslation();
  const settings = useUserSettings();
  const tz = settings.data?.timezone ?? null;
  const settingsFailed = tz === null && settings.isError;

  const [txOn, setTxOn] = useState(true);
  const [perfOn, setPerfOn] = useState(true);
  const [kinds, setKinds] = useState<ExportRecordKind[]>([
    ...EXPORT_RECORD_KINDS,
  ]);
  const [merge, setMerge] = useState(false);
  const [txRange, setTxRange] = useState<DateRangeValue>(ALL_TIME);
  const [perfRange, setPerfRange] = useState<DateRangeValue>(ALL_TIME);
  const [phase, setPhase] = useState<Phase>('idle');
  const [doneName, setDoneName] = useState('');
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const preparing = phase === 'preparing';

  // Worked out from "now": on each render for the page, and again when the
  // export starts, so a page left open past midnight sends today's windows.
  const resolve = (now: Date) => {
    const txWindow: ExportWindowResult | null =
      tz === null ? null : transactionsExportWindow(txRange, now, tz);
    const perfWindow = performanceExportWindow(perfRange, now);
    const txValid = !txOn || (kinds.length > 0 && txWindow?.ok === true);
    const perfValid = !perfOn || perfWindow.ok;
    const files = planExportFiles({
      transactions:
        txOn && txWindow?.ok ? { kinds, merge, window: txWindow.window } : null,
      performance:
        perfOn && perfWindow.ok ? { window: perfWindow.window } : null,
    });
    const valid = tz !== null && txValid && perfValid && files.length > 0;
    return { txWindow, perfWindow, files, valid };
  };
  const { txWindow, perfWindow, files, valid } = resolve(new Date());
  const stamp = tz === null ? null : exportStamp(new Date(), tz);
  // Only a selection that can be exported names a file.
  const outName =
    stamp === null || !valid ? null : exportOutputName(files, stamp);

  // Any change to the selection clears a finished or failed status.
  const touch =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A) => {
      if (phase !== 'idle' && phase !== 'preparing') setPhase('idle');
      fn(...args);
    };

  const toggleKind = touch((kind: ExportRecordKind, on: boolean) =>
    setKinds((ks) => (on ? [...ks, kind] : ks.filter((k) => k !== kind))),
  );

  const submit = async () => {
    if (preparing || tz === null) return;
    const now = new Date();
    const current = resolve(now);
    if (!current.valid) return;
    clearTimeout(resetTimer.current);
    setPhase('preparing');
    try {
      const { name, blob } = await buildExport(
        current.files,
        // Stamped when the export starts, like the server does.
        exportStamp(now, tz),
      );
      saveFile(blob, name);
      setDoneName(name);
      setPhase('done');
      resetTimer.current = setTimeout(() => setPhase('idle'), DONE_RESET_MS);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null;
      setPhase(
        status === 429 ? 'rateLimited' : status === 400 ? 'rejected' : 'failed',
      );
    }
  };

  const fmtDay = (day: string) =>
    new Intl.DateTimeFormat(i18n.language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${day}T00:00:00Z`));

  const txHint = (): { text: string | null; error: boolean } => {
    if (txWindow === null) return { text: null, error: false };
    if (!txWindow.ok) return { text: t('export.hintPickRange'), error: false };
    const { from, to } = txWindow.window;
    if (from === null) return { text: t('export.hintTxAll'), error: false };
    if (to === null) {
      return {
        text: t('export.hintTxFrom', { from: fmtDay(from) }),
        error: false,
      };
    }
    return {
      text: t('export.hintRange', { from: fmtDay(from), to: fmtDay(to) }),
      error: false,
    };
  };

  const perfHint = (): { text: string; error: boolean } => {
    if (!perfWindow.ok) {
      return perfWindow.problem === 'startsInFuture'
        ? { text: t('export.hintStartsInFuture'), error: true }
        : { text: t('export.hintPickRange'), error: false };
    }
    const { from, to } = perfWindow.window;
    if (from === null) return { text: t('export.hintPerfAll'), error: false };
    return {
      text:
        to === null
          ? t('export.hintPerfFromToday', { from: fmtDay(from) })
          : t('export.hintPerfFromTo', { from: fmtDay(from), to: fmtDay(to) }),
      error: false,
    };
  };

  const tx = txHint();
  const perf = perfHint();

  const status =
    phase === 'preparing' ? (
      <span className="flex items-center gap-2 text-[12.5px] leading-[1.45] text-fg-subtle">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
        {t('export.statusPreparing')}
      </span>
    ) : phase === 'done' ? (
      <span className="flex items-center gap-2 text-[12.5px] font-semibold leading-[1.45] text-success [overflow-wrap:anywhere]">
        <Check className="h-3.5 w-3.5 shrink-0" />
        {t('export.statusDone', { name: doneName })}
      </span>
    ) : phase === 'failed' ||
      phase === 'rateLimited' ||
      phase === 'rejected' ? (
      <span className="flex items-center gap-2 text-[12.5px] font-semibold leading-[1.45] text-destructive">
        <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
        {t(
          phase === 'rateLimited'
            ? 'export.statusRateLimited'
            : phase === 'rejected'
              ? 'export.statusRejected'
              : 'export.statusFailed',
        )}
      </span>
    ) : null;

  // A 400 is not offered as a retry: the same request would fail again.
  const retry = phase === 'failed' || phase === 'rateLimited';

  return (
    <div className="mx-auto max-w-[1100px]">
      <div className="mb-5">
        <h1 className="m-0 text-[19px] font-bold leading-tight tracking-tight text-fg md:text-[22px]">
          {t('export.title')}
        </h1>
        <p className="mt-1 text-[13px] text-fg-muted">{t('export.subtitle')}</p>
      </div>

      <div className="flex flex-col gap-3">
        <div
          className={cn(
            'grid grid-cols-1 gap-3 md:grid-cols-2',
            preparing && 'pointer-events-none opacity-60',
          )}
          inert={preparing}
        >
          <ExportSection
            id="export-transactions"
            on={txOn}
            onToggle={touch(setTxOn)}
            icon={<ArrowUpDown className="h-[18px] w-[18px]" />}
            title={t('export.txTitle')}
            description={t('export.txDesc')}
          >
            <ExportRangeField
              value={txRange}
              onChange={touch(setTxRange)}
              hint={tx.text}
              hintIsError={tx.error}
            />
            <div>
              <ExportFieldLabel>{t('export.types')}</ExportFieldLabel>
              <div className="flex flex-wrap gap-2">
                {EXPORT_RECORD_KINDS.map((kind) => {
                  const on = kinds.includes(kind);
                  const id = `export-kind-${kind}`;
                  return (
                    <label
                      key={kind}
                      htmlFor={id}
                      className={cn(
                        'inline-flex h-10 flex-[1_1_100%] cursor-pointer select-none items-center gap-2 whitespace-nowrap rounded-md border pl-2.5 pr-3 text-[12.5px] font-semibold transition-colors md:h-[34px] md:flex-none',
                        on
                          ? 'border-[color:color-mix(in_oklch,var(--color-primary)_35%,transparent)] bg-primary-soft text-fg'
                          : 'border-border-strong bg-surface text-fg-subtle hover:border-primary',
                      )}
                    >
                      <Checkbox
                        id={id}
                        checked={on}
                        onCheckedChange={(v) => toggleKind(kind, v === true)}
                        className="size-[15px]"
                      />
                      {t(KIND_LABEL_KEYS[kind])}
                    </label>
                  );
                })}
              </div>
              {txOn && kinds.length === 0 && (
                <ExportFieldHint error>
                  {t('export.typesRequired')}
                </ExportFieldHint>
              )}
              {kinds.length > 1 && (
                <div className="mt-3">
                  <ExportFieldLabel>{t('export.files')}</ExportFieldLabel>
                  <Segmented<'split' | 'merge'>
                    compact
                    className="ds-segmented--fill"
                    value={merge ? 'merge' : 'split'}
                    onChange={touch((v: 'split' | 'merge') =>
                      setMerge(v === 'merge'),
                    )}
                    options={[
                      { value: 'split', label: t('export.filesSplit') },
                      { value: 'merge', label: t('export.filesMerge') },
                    ]}
                    aria-label={t('export.files')}
                  />
                  <ExportFieldHint>
                    {t(
                      merge ? 'export.filesMergeHint' : 'export.filesSplitHint',
                    )}
                  </ExportFieldHint>
                </div>
              )}
            </div>
          </ExportSection>

          <ExportSection
            id="export-performance"
            on={perfOn}
            onToggle={touch(setPerfOn)}
            icon={<ChartLine className="h-[18px] w-[18px]" />}
            title={t('export.perfTitle')}
            description={t('export.perfDesc')}
          >
            <ExportRangeField
              value={perfRange}
              onChange={touch(setPerfRange)}
              hint={perf.text}
              hintIsError={perf.error}
            />
          </ExportSection>
        </div>

        {/* On a phone the action bar sticks to the bottom of the screen,
            edge to edge, above the home indicator. */}
        <div className="sticky bottom-0 z-20 -mx-4 flex sm:-mx-6 flex-col bg-surface shadow-[0_-1px_0_var(--color-border),0_-8px_20px_-12px_rgba(15,23,42,0.18)] md:static md:mx-0 md:rounded-lg md:shadow-[var(--shadow-card-inset),var(--shadow-card)]">
          <div className="flex flex-wrap items-center gap-3.5 px-3.5 sm:px-6 pb-[calc(12px+env(safe-area-inset-bottom))] pt-3 md:px-5 md:py-3.5">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-fg-muted">
                {t('export.youReceive')}
              </span>
              {outName === null ? (
                <span className="text-[12.5px] text-fg-muted">
                  {t(
                    settingsFailed
                      ? 'export.settingsFailed'
                      : tz === null
                        ? 'common.loading'
                        : !txOn && !perfOn
                          ? 'export.nothingSelected'
                          : 'export.fixSelection',
                  )}
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn(
                      'inline-flex min-w-0 items-center gap-[5px] rounded-sm border py-[3px] pl-[7px] pr-[9px] text-xs [overflow-wrap:anywhere]',
                      files.length > 1
                        ? 'border-transparent bg-primary-soft font-semibold text-fg [&>svg]:text-primary'
                        : 'border-border bg-surface-muted font-medium text-fg-subtle [&>svg]:text-fg-muted',
                    )}
                  >
                    <FileText className="h-[13px] w-[13px] shrink-0" />
                    {outName}
                  </span>
                  {files.length > 1 && (
                    <span className="text-[11.5px] text-fg-muted">
                      {t('export.fileCount', { count: files.length })}
                    </span>
                  )}
                </span>
              )}
            </div>
            <Button
              className="h-11 w-full shrink-0 md:h-[var(--control-h-xl)] md:w-auto"
              // Not `disabled` while preparing: a disabled button drops the
              // keyboard focus. `submit` ignores clicks until it is done.
              disabled={!valid}
              aria-disabled={preparing}
              onClick={() => void submit()}
            >
              {preparing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : retry ? (
                <RefreshCw className="h-[15px] w-[15px]" />
              ) : (
                <Download className="h-[15px] w-[15px]" />
              )}
              {t(
                preparing
                  ? 'export.preparing'
                  : retry
                    ? 'export.tryAgain'
                    : 'export.export',
              )}
            </Button>
          </div>
          {/* Always in the page, so screen readers announce each change. */}
          <div
            role="status"
            className={
              status
                ? '-order-1 border-b border-border px-3.5 py-2.5 sm:px-6 md:order-none md:border-b-0 md:border-t md:px-5 md:py-[11px]'
                : undefined
            }
          >
            {status}
          </div>
        </div>
      </div>
    </div>
  );
}
