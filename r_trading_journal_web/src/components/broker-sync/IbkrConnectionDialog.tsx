import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Loader2,
  Trash2,
} from 'lucide-react';
import {
  BROKER_FLEX_QUERY_ID_MAX_LENGTH,
  BROKER_FLEX_TOKEN_MAX_LENGTH,
  BROKER_FLEX_TOKEN_MIN_LENGTH,
  IBKR_DEFAULT_REPORT_TIMEZONE,
  type BrokerConnection,
} from '../../utils/api';
import {
  useDeleteIbkrConnection,
  useTestIbkrConnection,
  useUpsertIbkrConnection,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { AnnouncementBanner } from '../ds';
import { Button } from '../ds-primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ds-primitives/dialog';
import { Input } from '../ds-primitives/input';
import { Label } from '../ds-primitives/label';
import { Switch } from '../ds-primitives/switch';
import { TimezoneCombobox } from '../ds-primitives/timezone-combobox';
import { BrokerBadge } from './BrokerIcons';
import { resolveBrokerSyncErrorMessage } from './brokerSyncFormat';

export interface IbkrConnectionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connection: BrokerConnection | null;
}

const FLEX_QUERY_ID_PATTERN = new RegExp(
  `^[0-9A-Za-z_-]{1,${BROKER_FLEX_QUERY_ID_MAX_LENGTH}}$`,
);

function IbkrConnectionDialogBody({
  onOpenChange,
  connection,
}: Omit<IbkrConnectionDialogProps, 'open'>) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const upsertMutation = useUpsertIbkrConnection();
  const testMutation = useTestIbkrConnection();
  const deleteMutation = useDeleteIbkrConnection();

  const isConnected = connection?.connected === true;
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [flexQueryId, setFlexQueryId] = useState(
    () => connection?.flexQueryId ?? '',
  );
  const [reportTimezone, setReportTimezone] = useState(
    () => connection?.reportTimezone || IBKR_DEFAULT_REPORT_TIMEZONE,
  );
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(() =>
    connection?.connected ? connection.autoSyncEnabled : true,
  );
  const [autoApproveEnabled, setAutoApproveEnabled] = useState(() =>
    connection?.connected ? connection.autoApproveEnabled : false,
  );
  const [checklistOpen, setChecklistOpen] = useState(
    () => !connection?.connected,
  );
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const busy =
    upsertMutation.isPending ||
    testMutation.isPending ||
    deleteMutation.isPending;

  const validateToken = (
    rawToken: string,
    required: boolean,
  ): string | null => {
    if (!rawToken) {
      return required ? t('brokerSync.errors.TOKEN_REQUIRED') : null;
    }
    if (/\s/.test(rawToken)) {
      return t('brokerSync.connectionDialog.tokenNoWhitespace');
    }
    if (rawToken.length < BROKER_FLEX_TOKEN_MIN_LENGTH) {
      return t('brokerSync.connectionDialog.tokenMinLength', {
        min: BROKER_FLEX_TOKEN_MIN_LENGTH,
      });
    }
    return null;
  };

  const handleTest = async () => {
    setError(null);
    setTestResult(null);

    const trimmedToken = token.trim();
    const trimmedQueryId = flexQueryId.trim();
    const tokenErr = validateToken(trimmedToken, !isConnected);
    if (tokenErr) {
      setError(tokenErr);
      return;
    }
    if (
      (!isConnected && !trimmedQueryId) ||
      (trimmedQueryId && !FLEX_QUERY_ID_PATTERN.test(trimmedQueryId))
    ) {
      setError(t('brokerSync.connectionDialog.queryIdInvalid'));
      return;
    }

    try {
      await testMutation.mutateAsync({
        ...(trimmedToken ? { token: trimmedToken } : {}),
        ...(trimmedQueryId ? { flexQueryId: trimmedQueryId } : {}),
      });
      setTestResult({
        ok: true,
        message: t('brokerSync.connectionDialog.testSuccess'),
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: t('brokerSync.connectionDialog.testFailed', {
          reason: resolveBrokerSyncErrorMessage(err, t, 'IBKR'),
        }),
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTestResult(null);

    const trimmedToken = token.trim();
    const trimmedQueryId = flexQueryId.trim();

    const tokenErr = validateToken(trimmedToken, !isConnected);
    if (tokenErr) {
      setError(tokenErr);
      return;
    }
    if (!FLEX_QUERY_ID_PATTERN.test(trimmedQueryId)) {
      setError(t('brokerSync.connectionDialog.queryIdInvalid'));
      return;
    }

    try {
      await upsertMutation.mutateAsync({
        ...(trimmedToken ? { token: trimmedToken } : {}),
        flexQueryId: trimmedQueryId,
        reportTimezone,
        autoSyncEnabled,
        autoApproveEnabled,
      });
      setToken('');
      setShowToken(false);
      dialog.success(t('brokerSync.connectionDialog.saveSuccess'));
      onOpenChange(false);
    } catch (err) {
      setError(resolveBrokerSyncErrorMessage(err, t, 'IBKR'));
    }
  };

  const handleDisconnect = async () => {
    const confirmed = await dialog.showDialog({
      title: t('brokerSync.connectionDialog.disconnectTitle'),
      message: t('brokerSync.connectionDialog.disconnectMessage'),
      icon: 'warning',
      primaryButton: {
        label: t('brokerSync.actions.disconnect'),
        variant: 'destructive',
      },
      showCancel: true,
    });
    if (!confirmed) return;

    setError(null);
    try {
      await deleteMutation.mutateAsync();
      dialog.success(t('brokerSync.connectionDialog.disconnectSuccess'));
      onOpenChange(false);
    } catch (err) {
      setError(resolveBrokerSyncErrorMessage(err, t, 'IBKR'));
    }
  };

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
      {error && (
        <AnnouncementBanner
          tone="danger"
          toneLabel={t('a11y.bannerTone.danger')}
        >
          {error}
        </AnnouncementBanner>
      )}

      {testResult && (
        <AnnouncementBanner
          tone={testResult.ok ? 'info' : 'danger'}
          toneLabel={t(
            testResult.ok ? 'a11y.bannerTone.info' : 'a11y.bannerTone.danger',
          )}
        >
          {testResult.message}
        </AnnouncementBanner>
      )}

      <div className="rounded-lg border border-border bg-surface-sunken/30">
        <button
          type="button"
          onClick={() => setChecklistOpen((v) => !v)}
          aria-expanded={checklistOpen}
          className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium text-fg hover:bg-surface-sunken/50 transition-colors rounded-lg"
        >
          <span>{t('brokerSync.connectionDialog.checklistTitle')}</span>
          {checklistOpen ? (
            <ChevronDown className="w-4 h-4 text-fg-muted" aria-hidden />
          ) : (
            <ChevronRight className="w-4 h-4 text-fg-muted" aria-hidden />
          )}
        </button>
        {checklistOpen && (
          <ol className="list-decimal list-inside space-y-1.5 border-t border-border px-3 py-3 text-xs text-fg-subtle leading-relaxed">
            <li>{t('brokerSync.connectionDialog.checklistStep1')}</li>
            <li>{t('brokerSync.connectionDialog.checklistStep2')}</li>
            <li>{t('brokerSync.connectionDialog.checklistStep3')}</li>
            <li>{t('brokerSync.connectionDialog.checklistStep4')}</li>
            <li>{t('brokerSync.connectionDialog.checklistStep5')}</li>
            <li>{t('brokerSync.connectionDialog.checklistStep6')}</li>
          </ol>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ibkr-token">
          {t('brokerSync.connectionDialog.token')}
        </Label>
        <div className="relative">
          <Input
            id="ibkr-token"
            type={showToken ? 'text' : 'password'}
            autoComplete="new-password"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            maxLength={BROKER_FLEX_TOKEN_MAX_LENGTH}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={
              isConnected && connection?.tokenLast4
                ? t('brokerSync.connectionDialog.tokenPlaceholderSaved', {
                    last4: connection.tokenLast4,
                  })
                : t('brokerSync.connectionDialog.tokenPlaceholderNew')
            }
            disabled={busy}
            className="pr-11"
          />
          <button
            type="button"
            disabled={busy}
            aria-label={t(
              showToken
                ? 'brokerSync.connectionDialog.hideToken'
                : 'brokerSync.connectionDialog.showToken',
            )}
            onClick={() => setShowToken((v) => !v)}
            className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-fg-muted hover:text-fg hover:bg-surface-sunken disabled:opacity-50 transition-colors"
          >
            {showToken ? (
              <EyeOff className="w-4 h-4" />
            ) : (
              <Eye className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ibkr-query-id">
          {t('brokerSync.connectionDialog.queryId')}
        </Label>
        <Input
          id="ibkr-query-id"
          type="text"
          autoComplete="off"
          maxLength={BROKER_FLEX_QUERY_ID_MAX_LENGTH}
          value={flexQueryId}
          onChange={(e) => setFlexQueryId(e.target.value)}
          placeholder={t('brokerSync.connectionDialog.queryIdPlaceholder')}
          disabled={busy}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ibkr-report-tz">
          {t('brokerSync.connectionDialog.reportTimezone')}
        </Label>
        <TimezoneCombobox
          id="ibkr-report-tz"
          value={reportTimezone}
          onChange={setReportTimezone}
          disabled={busy}
        />
        <p className="text-xs text-fg-muted">
          {t('brokerSync.connectionDialog.reportTimezoneHint')}
        </p>
      </div>

      <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
        <div className="space-y-0.5">
          <label
            htmlFor="ibkr-auto-sync"
            className="text-sm font-medium text-fg cursor-pointer"
          >
            {t('brokerSync.connectionDialog.autoSyncLabel')}
          </label>
          <p className="text-xs text-fg-muted">
            {t('brokerSync.connectionDialog.autoSyncDesc')}
          </p>
        </div>
        <Switch
          id="ibkr-auto-sync"
          checked={autoSyncEnabled}
          onCheckedChange={setAutoSyncEnabled}
          disabled={busy}
        />
      </div>

      <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
        <div className="space-y-0.5">
          <label
            htmlFor="ibkr-auto-approve"
            className="text-sm font-medium text-fg cursor-pointer"
          >
            {t('brokerSync.connectionDialog.autoApproveLabel')}
          </label>
          <p className="text-xs text-fg-muted">
            {t('brokerSync.connectionDialog.autoApproveDesc')}
          </p>
        </div>
        <Switch
          id="ibkr-auto-approve"
          checked={autoApproveEnabled}
          onCheckedChange={setAutoApproveEnabled}
          disabled={busy}
        />
      </div>

      <DialogFooter className="flex-col-reverse sm:flex-row sm:justify-between gap-2 pt-2">
        <div>
          {isConnected && (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void handleDisconnect()}
              className="w-full sm:w-auto"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('brokerSync.actions.disconnect')}
            </Button>
          )}
        </div>
        <div className="flex flex-col-reverse sm:flex-row gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => void handleTest()}
          >
            {testMutation.isPending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('brokerSync.actions.testing')}
              </>
            ) : (
              t('brokerSync.actions.testConnection')
            )}
          </Button>
          <Button type="submit" disabled={busy}>
            {upsertMutation.isPending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('common.saving')}
              </>
            ) : (
              t('common.save')
            )}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export function IbkrConnectionDialog({
  open,
  onOpenChange,
  connection,
}: IbkrConnectionDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start gap-3">
            <BrokerBadge provider="IBKR" size="md" />
            <div className="space-y-1">
              <DialogTitle>
                {t('brokerSync.connectionDialog.title')}
              </DialogTitle>
              <DialogDescription>
                {t('brokerSync.connectionDialog.description')}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        {open && (
          <IbkrConnectionDialogBody
            onOpenChange={onOpenChange}
            connection={connection}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
