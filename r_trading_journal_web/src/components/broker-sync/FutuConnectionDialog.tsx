import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Trash2,
} from 'lucide-react';
import {
  FUTU_APP_KEY_MAX_LENGTH,
  FUTU_APP_KEY_MIN_LENGTH,
  FUTU_DEFAULT_CASH_LOG_CURRENCY,
  FUTU_DEFAULT_REPORT_TIMEZONE,
  FUTU_PRIVATE_KEY_MAX_LENGTH,
  type BrokerConnection,
  type FutuAuthorizedAccount,
} from '../../utils/api';
import {
  useDeleteFutuConnection,
  useGenerateFutuKeyPair,
  useTestFutuConnection,
  useUpsertFutuConnection,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { AnnouncementBanner, Pill } from '../ds';
import { Button } from '../ds-primitives/button';
import { Checkbox } from '../ds-primitives/checkbox';
import { CurrencySelect } from '../ds-primitives/currency-select';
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
import { Textarea } from '../ds-primitives/textarea';
import { TimezoneCombobox } from '../ds-primitives/timezone-combobox';
import { BrokerBadge } from './BrokerIcons';
import { resolveBrokerSyncErrorMessage } from './brokerSyncFormat';

export interface FutuConnectionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connection: BrokerConnection | null;
}

const MASKED_TEXTAREA_STYLE = {
  WebkitTextSecurity: 'disc',
} as CSSProperties;

function FutuConnectionDialogBody({
  onOpenChange,
  connection,
}: Omit<FutuConnectionDialogProps, 'open'>) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const generateKeyPair = useGenerateFutuKeyPair();
  const upsertConnection = useUpsertFutuConnection();
  const testConnection = useTestFutuConnection();
  const deleteConnection = useDeleteFutuConnection();

  const isConnected = connection?.connected === true;
  const savedConfig = connection?.providerConfig ?? null;

  const [appKey, setAppKey] = useState('');
  const [showAppKey, setShowAppKey] = useState(false);
  const [publicKeyPem, setPublicKeyPem] = useState(
    () => savedConfig?.publicKeyPem ?? '',
  );
  const [privateKeyPem, setPrivateKeyPem] = useState('');
  const [hasGeneratedKey, setHasGeneratedKey] = useState(false);
  const [manualKeyOpen, setManualKeyOpen] = useState(false);
  const [showPrivateKey, setShowPrivateKey] = useState(false);
  const [copiedPublicKey, setCopiedPublicKey] = useState(false);

  const [accounts, setAccounts] = useState<FutuAuthorizedAccount[]>(
    () => savedConfig?.authorizedAccounts ?? [],
  );
  const [selectedAccountIds, setSelectedAccountIds] = useState<Set<string>>(
    () => new Set(savedConfig?.selectedAccountIds ?? []),
  );
  const [defaultCashLogCurrency, setDefaultCashLogCurrency] = useState(
    () => savedConfig?.defaultCashLogCurrency || FUTU_DEFAULT_CASH_LOG_CURRENCY,
  );
  const [reportTimezone, setReportTimezone] = useState(
    () => connection?.reportTimezone || FUTU_DEFAULT_REPORT_TIMEZONE,
  );
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(() =>
    connection?.connected ? connection.autoSyncEnabled : true,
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
    generateKeyPair.isPending ||
    upsertConnection.isPending ||
    testConnection.isPending ||
    deleteConnection.isPending;

  const validateAppKey = (raw: string, required: boolean): string | null => {
    if (!raw) {
      return required ? t('brokerSync.futuDialog.appKeyRequired') : null;
    }
    if (/\s/.test(raw)) {
      return t('brokerSync.futuDialog.appKeyNoWhitespace');
    }
    if (raw.length < FUTU_APP_KEY_MIN_LENGTH) {
      return t('brokerSync.futuDialog.appKeyMinLength', {
        min: FUTU_APP_KEY_MIN_LENGTH,
      });
    }
    return null;
  };

  const handleGenerateKeyPair = async () => {
    setError(null);
    setTestResult(null);
    setCopiedPublicKey(false);
    try {
      const pair = await generateKeyPair.mutateAsync();
      setPublicKeyPem(pair.publicKeyPem);
      setPrivateKeyPem(pair.privateKeyPem);
      setHasGeneratedKey(true);
      setManualKeyOpen(false);
      setShowPrivateKey(false);
    } catch (err) {
      setError(resolveBrokerSyncErrorMessage(err, t));
    }
  };

  const handleCopyPublicKey = async () => {
    if (!publicKeyPem) return;
    try {
      await navigator.clipboard.writeText(publicKeyPem);
      setCopiedPublicKey(true);
      setTimeout(() => setCopiedPublicKey(false), 2000);
    } catch {
      setError(t('brokerSync.futuDialog.copyFailed'));
    }
  };

  const toggleAccountSelection = (accountId: string, checked: boolean) => {
    setSelectedAccountIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(accountId);
      else next.delete(accountId);
      return next;
    });
  };

  const selectedIdsPayload = (): string[] | undefined => {
    if (accounts.length === 0) return undefined;
    return accounts
      .filter((a) => selectedAccountIds.has(a.accountId))
      .map((a) => a.accountId);
  };

  const handleTest = async () => {
    setError(null);
    setTestResult(null);

    const trimmedAppKey = appKey.trim();
    const trimmedPrivateKey = privateKeyPem.trim();
    const keyErr = validateAppKey(trimmedAppKey, !isConnected);
    if (keyErr) {
      setError(keyErr);
      return;
    }
    if (!isConnected && !trimmedPrivateKey) {
      setError(t('brokerSync.futuDialog.privateKeyRequired'));
      return;
    }

    try {
      const res = await testConnection.mutateAsync({
        ...(trimmedAppKey ? { appKey: trimmedAppKey } : {}),
        ...(trimmedPrivateKey ? { privateKeyPem: trimmedPrivateKey } : {}),
        ...(selectedIdsPayload()
          ? { selectedAccountIds: selectedIdsPayload() }
          : {}),
      });
      setAccounts(res.accounts);
      setSelectedAccountIds((prev) => {
        const availableIds = new Set(res.accounts.map((a) => a.accountId));
        const kept = [...prev].filter((id) => availableIds.has(id));
        if (kept.length > 0) return new Set(kept);
        return availableIds;
      });
      setTestResult({
        ok: true,
        message: t('brokerSync.futuDialog.testSuccess', {
          count: res.accounts.length,
        }),
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: t('brokerSync.futuDialog.testFailed', {
          reason: resolveBrokerSyncErrorMessage(err, t),
        }),
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTestResult(null);

    const trimmedAppKey = appKey.trim();
    const trimmedPrivateKey = privateKeyPem.trim();

    const keyErr = validateAppKey(trimmedAppKey, !isConnected);
    if (keyErr) {
      setError(keyErr);
      return;
    }
    if (!isConnected && !trimmedPrivateKey) {
      setError(t('brokerSync.futuDialog.privateKeyRequired'));
      return;
    }

    const pickedIds = selectedIdsPayload();
    if (accounts.length > 0 && (!pickedIds || pickedIds.length === 0)) {
      setError(t('brokerSync.futuDialog.selectAtLeastOneAccount'));
      return;
    }

    try {
      await upsertConnection.mutateAsync({
        ...(trimmedAppKey ? { appKey: trimmedAppKey } : {}),
        ...(trimmedPrivateKey ? { privateKeyPem: trimmedPrivateKey } : {}),
        ...(pickedIds ? { selectedAccountIds: pickedIds } : {}),
        defaultCashLogCurrency,
        reportTimezone,
        autoSyncEnabled,
      });
      setAppKey('');
      setPrivateKeyPem('');
      setHasGeneratedKey(false);
      setShowAppKey(false);
      setShowPrivateKey(false);
      dialog.success(t('brokerSync.futuDialog.saveSuccess'));
      onOpenChange(false);
    } catch (err) {
      setError(resolveBrokerSyncErrorMessage(err, t));
    }
  };

  const handleDisconnect = async () => {
    const confirmed = await dialog.showDialog({
      title: t('brokerSync.futuDialog.disconnectTitle'),
      message: t('brokerSync.futuDialog.disconnectMessage'),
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
      await deleteConnection.mutateAsync();
      dialog.success(t('brokerSync.futuDialog.disconnectSuccess'));
      onOpenChange(false);
    } catch (err) {
      setError(resolveBrokerSyncErrorMessage(err, t));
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
          <span>{t('brokerSync.futuDialog.checklistTitle')}</span>
          {checklistOpen ? (
            <ChevronDown className="w-4 h-4 text-fg-muted" aria-hidden />
          ) : (
            <ChevronRight className="w-4 h-4 text-fg-muted" aria-hidden />
          )}
        </button>
        {checklistOpen && (
          <ol className="list-decimal list-inside space-y-1.5 border-t border-border px-3 py-3 text-xs text-fg-subtle leading-relaxed">
            <li>{t('brokerSync.futuDialog.checklistStep1')}</li>
            <li>{t('brokerSync.futuDialog.checklistStep2')}</li>
            <li>
              {t('brokerSync.futuDialog.checklistStep3Prefix')}{' '}
              <a
                href="https://open.futunn.com/dashboard"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline underline-offset-2"
              >
                open.futunn.com/dashboard
              </a>{' '}
              {t('brokerSync.futuDialog.checklistStep3Suffix')}
            </li>
            <li>{t('brokerSync.futuDialog.checklistStep4')}</li>
            <li>{t('brokerSync.futuDialog.checklistStep5')}</li>
          </ol>
        )}
      </div>

      <div className="space-y-3 rounded-lg border border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-fg">
              {t('brokerSync.futuDialog.keyPairTitle')}
            </div>
            <p className="text-xs text-fg-muted">
              {t('brokerSync.futuDialog.keyPairDesc')}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void handleGenerateKeyPair()}
          >
            {generateKeyPair.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <KeyRound className="w-4 h-4" />
            )}
            {t('brokerSync.futuDialog.generateKeyPair')}
          </Button>
        </div>

        {publicKeyPem && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="futu-public-key">
                {hasGeneratedKey
                  ? t('brokerSync.futuDialog.publicKeyLabel')
                  : t('brokerSync.futuDialog.savedPublicKeyLabel')}
              </Label>
              <Button
                type="button"
                size="sm"
                variant="quiet"
                onClick={() => void handleCopyPublicKey()}
              >
                {copiedPublicKey ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    {t('brokerSync.futuDialog.copied')}
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {t('brokerSync.futuDialog.copyPublicKey')}
                  </>
                )}
              </Button>
            </div>
            <Textarea
              id="futu-public-key"
              readOnly
              rows={3}
              value={publicKeyPem}
              className="font-mono text-xs resize-none bg-surface-sunken/50"
            />
          </div>
        )}

        {hasGeneratedKey && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-surface-sunken/40 px-2.5 py-2 text-xs text-fg-subtle">
            <span>{t('brokerSync.futuDialog.generatedKeyReady')}</span>
            <button
              type="button"
              onClick={() => {
                setManualKeyOpen((v) => !v);
                setShowPrivateKey(false);
              }}
              className="text-primary hover:underline font-medium"
            >
              {manualKeyOpen
                ? t('brokerSync.futuDialog.hidePrivateKeyInput')
                : t('brokerSync.futuDialog.pasteManualKey')}
            </button>
          </div>
        )}

        {!hasGeneratedKey && (
          <button
            type="button"
            onClick={() => setManualKeyOpen((v) => !v)}
            className="text-xs font-medium text-primary hover:underline"
          >
            {manualKeyOpen
              ? t('brokerSync.futuDialog.hidePrivateKeyInput')
              : t('brokerSync.futuDialog.pasteManualKey')}
          </button>
        )}

        {manualKeyOpen && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="futu-private-key">
                {t('brokerSync.futuDialog.privateKeyLabel')}
              </Label>
              <button
                type="button"
                disabled={busy}
                aria-label={t(
                  showPrivateKey
                    ? 'brokerSync.futuDialog.hidePrivateKey'
                    : 'brokerSync.futuDialog.showPrivateKey',
                )}
                onClick={() => setShowPrivateKey((v) => !v)}
                className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg transition-colors"
              >
                {showPrivateKey ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                {t(
                  showPrivateKey
                    ? 'brokerSync.futuDialog.hidePrivateKey'
                    : 'brokerSync.futuDialog.showPrivateKey',
                )}
              </button>
            </div>
            <Textarea
              id="futu-private-key"
              autoComplete="new-password"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="none"
              rows={4}
              maxLength={FUTU_PRIVATE_KEY_MAX_LENGTH}
              value={privateKeyPem}
              onChange={(e) => {
                setPrivateKeyPem(e.target.value);
                setHasGeneratedKey(false);
              }}
              placeholder={
                isConnected
                  ? t('brokerSync.futuDialog.privateKeyPlaceholderSaved')
                  : t('brokerSync.futuDialog.privateKeyPlaceholderNew')
              }
              disabled={busy}
              className="font-mono text-xs"
              style={
                !showPrivateKey && privateKeyPem
                  ? MASKED_TEXTAREA_STYLE
                  : undefined
              }
            />
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="futu-app-key">
          {t('brokerSync.futuDialog.appKeyLabel')}
        </Label>
        <div className="relative">
          <Input
            id="futu-app-key"
            type={showAppKey ? 'text' : 'password'}
            autoComplete="new-password"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            maxLength={FUTU_APP_KEY_MAX_LENGTH}
            value={appKey}
            onChange={(e) => setAppKey(e.target.value)}
            placeholder={
              isConnected && connection?.tokenLast4
                ? t('brokerSync.futuDialog.appKeyPlaceholderSaved', {
                    last4: connection.tokenLast4,
                  })
                : t('brokerSync.futuDialog.appKeyPlaceholderNew')
            }
            disabled={busy}
            className="pr-11"
          />
          <button
            type="button"
            disabled={busy}
            aria-label={t(
              showAppKey
                ? 'brokerSync.futuDialog.hideAppKey'
                : 'brokerSync.futuDialog.showAppKey',
            )}
            onClick={() => setShowAppKey((v) => !v)}
            className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-fg-muted hover:text-fg hover:bg-surface-sunken disabled:opacity-50 transition-colors"
          >
            {showAppKey ? (
              <EyeOff className="w-4 h-4" />
            ) : (
              <Eye className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {accounts.length > 0 && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-fg">
              {t('brokerSync.futuDialog.accountsTitle')}
            </div>
            <p className="text-xs text-fg-muted">
              {t('brokerSync.futuDialog.accountsDesc')}
            </p>
          </div>
          <div className="space-y-2">
            {accounts.map((acc) => {
              const checkboxId = `futu-acc-${acc.accountId}`;
              return (
                <label
                  key={acc.accountId}
                  htmlFor={checkboxId}
                  className="flex items-start gap-2.5 rounded-md border border-border/70 px-2.5 py-2 cursor-pointer hover:bg-surface-sunken/40 transition-colors"
                >
                  <Checkbox
                    id={checkboxId}
                    checked={selectedAccountIds.has(acc.accountId)}
                    onCheckedChange={(checked) =>
                      toggleAccountSelection(acc.accountId, checked === true)
                    }
                    disabled={busy}
                    className="mt-0.5 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-fg truncate">
                        {acc.displayName || acc.accountId}
                      </span>
                      <Pill variant={acc.isCrypto ? 'info' : 'neutral'}>
                        {t(
                          acc.isCrypto
                            ? 'brokerSync.futuDialog.accountCrypto'
                            : 'brokerSync.futuDialog.accountSecurities',
                        )}
                      </Pill>
                      {acc.accType && (
                        <Pill variant="neutral">{acc.accType}</Pill>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
                      {acc.securityFirm && <span>{acc.securityFirm}</span>}
                      <span className="font-mono">
                        ••••{acc.accountId.slice(-4)}
                      </span>
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="futu-cash-currency">
          {t('brokerSync.futuDialog.defaultCashLogCurrency')}
        </Label>
        <CurrencySelect
          id="futu-cash-currency"
          value={defaultCashLogCurrency}
          onValueChange={setDefaultCashLogCurrency}
          disabled={busy}
        />
        <p className="text-xs text-fg-muted">
          {t('brokerSync.futuDialog.defaultCashLogCurrencyHint')}
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="futu-report-tz">
          {t('brokerSync.connectionDialog.reportTimezone')}
        </Label>
        <TimezoneCombobox
          id="futu-report-tz"
          value={reportTimezone}
          onChange={setReportTimezone}
          disabled={busy}
        />
        <p className="text-xs text-fg-muted">
          {t('brokerSync.futuDialog.reportTimezoneHint')}
        </p>
      </div>

      <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
        <div className="space-y-0.5">
          <label
            htmlFor="futu-auto-sync"
            className="text-sm font-medium text-fg cursor-pointer"
          >
            {t('brokerSync.connectionDialog.autoSyncLabel')}
          </label>
          <p className="text-xs text-fg-muted">
            {t('brokerSync.connectionDialog.autoSyncDesc')}
          </p>
        </div>
        <Switch
          id="futu-auto-sync"
          checked={autoSyncEnabled}
          onCheckedChange={setAutoSyncEnabled}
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
            {testConnection.isPending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('brokerSync.actions.testing')}
              </>
            ) : (
              t('brokerSync.actions.testConnection')
            )}
          </Button>
          <Button type="submit" disabled={busy}>
            {upsertConnection.isPending ? (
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

export function FutuConnectionDialog({
  open,
  onOpenChange,
  connection,
}: FutuConnectionDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start gap-3">
            <BrokerBadge provider="FUTU" size="md" />
            <div className="space-y-1">
              <DialogTitle>{t('brokerSync.futuDialog.title')}</DialogTitle>
              <DialogDescription>
                {t('brokerSync.futuDialog.description')}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        {open && (
          <FutuConnectionDialogBody
            onOpenChange={onOpenChange}
            connection={connection}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
