import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthProfile, useGoogleLink, useGoogleUnlink } from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import { Button } from '../../ds-primitives/button';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { SettingsShimmer } from '../../LoadingShimmers';
import { GoogleSignInButton } from '../../GoogleSignInButton';
import { isGoogleConfigured } from '../../../utils/google';
import { ApiError } from '../../../utils/api';
import type { LinkedProvider } from '../../../types';

const GOOGLE_PROVIDER = 'google';

export function ConnectionsPanel() {
  const profileQuery = useAuthProfile();
  if (profileQuery.isLoading || !profileQuery.data) {
    return <SettingsShimmer />;
  }
  return (
    <ConnectionsPanelInner
      hasPassword={profileQuery.data.hasPassword}
      linkedProviders={profileQuery.data.linkedProviders}
    />
  );
}

function ConnectionsPanelInner({
  hasPassword,
  linkedProviders,
}: {
  hasPassword: boolean;
  linkedProviders: LinkedProvider[];
}) {
  const { t } = useTranslation();
  const google = linkedProviders.find((p) => p.provider === GOOGLE_PROVIDER);
  const otherProviderCount = linkedProviders.filter(
    (p) => p.provider !== GOOGLE_PROVIDER,
  ).length;

  return (
    <PanelLayout
      title={t('settings.navConnections')}
      sub={t('settings.connectionsPanelSub')}
      hideSaveBar
    >
      <PanelCard noPad>
        <GoogleConnectionRow
          google={google}
          hasPassword={hasPassword}
          otherProviderCount={otherProviderCount}
        />
        <div className="border-t border-border" />
        <MoreProvidersRow />
      </PanelCard>
    </PanelLayout>
  );
}

function GoogleConnectionRow({
  google,
  hasPassword,
  otherProviderCount,
}: {
  google: LinkedProvider | undefined;
  hasPassword: boolean;
  otherProviderCount: number;
}) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const linkMutation = useGoogleLink();
  const unlinkMutation = useGoogleUnlink();

  const isLinked = !!google;
  // The backend itself refuses to unlink when it would leave the user
  // without any way to sign in (no password AND no other identity). We mirror
  // the gate here so the button shows a tooltip explanation instead of
  // failing the request — the server check stays as the source of truth.
  // Counting via filter at the outer (rather than a hardcoded constant) is
  // what makes the gate self-correcting when the LinkedProvider list grows.
  const wouldStrand = isLinked && !hasPassword && otherProviderCount === 0;

  // Block a second click while the confirm dialog is open. Without this a
  // double-click stacks two confirms, both of which fire DELETE on accept.
  const confirmInFlight = useRef(false);
  const onUnlink = () => {
    if (confirmInFlight.current || unlinkMutation.isPending) return;
    confirmInFlight.current = true;
    void dialog
      .confirm(
        t('settings.googleDisconnectConfirmMessage'),
        t('settings.googleDisconnectConfirmTitle'),
      )
      .then((ok) => {
        confirmInFlight.current = false;
        if (!ok) return;
        unlinkMutation.mutate(undefined, {
          onSuccess: () => {
            void dialog.success(t('settings.googleDisconnectedSuccess'));
          },
          onError: (err) => {
            const message =
              err instanceof ApiError && err.message
                ? err.message
                : t('settings.googleDisconnectFailed');
            void dialog.error(message);
          },
        });
      });
  };

  const onLinkToken = (idToken: string) => {
    linkMutation.mutate(idToken, {
      onSuccess: () => {
        void dialog.success(t('settings.googleConnectedSuccess'));
      },
      onError: (err) => {
        const message =
          err instanceof ApiError && err.message
            ? err.message
            : t('settings.googleConnectFailed');
        void dialog.error(message);
      },
    });
  };

  const onLinkError = (err: Error) => {
    void dialog.error(err.message || t('settings.googleConnectFailed'));
  };

  return (
    <div className="flex items-start gap-3 px-5 py-4">
      <GoogleIcon />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-fg">
          {t('settings.googleProviderName')}
        </div>
        <div className="mt-0.5 truncate text-xs text-fg-muted">
          {isLinked
            ? (google.email ?? t('settings.googleLinkedNoEmail'))
            : t('settings.notConnected')}
        </div>
      </div>
      <div className="shrink-0 flex items-center gap-3">
        {isLinked ? (
          <>
            <ConnectedPill />
            <Button
              type="button"
              variant="ghost"
              onClick={onUnlink}
              disabled={unlinkMutation.isPending || wouldStrand}
              title={
                wouldStrand
                  ? t('settings.googleDisconnectBlockedHint')
                  : undefined
              }
            >
              {unlinkMutation.isPending
                ? t('common.saving')
                : t('settings.googleDisconnect')}
            </Button>
          </>
        ) : !isGoogleConfigured() ? (
          <div className="text-xs text-fg-muted">
            {t('auth.googleSignInNotConfigured')}
          </div>
        ) : (
          // Render the official GIS button directly — wrapping it in our own
          // "Connect Google" button would force the user to click twice and
          // the SDK doesn't expose a programmatic "open the popup" entry.
          <GoogleSignInButton
            onToken={onLinkToken}
            onError={onLinkError}
            text="continue_with"
          />
        )}
      </div>
    </div>
  );
}

function MoreProvidersRow() {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3 bg-surface-muted px-5 py-4">
      <div className="w-9 h-9 shrink-0 rounded-full border border-dashed border-border-strong inline-flex items-center justify-center text-lg text-fg-muted">
        +
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-fg">
          {t('settings.moreProvidersTitle')}
        </div>
      </div>
      <div className="shrink-0">
        <span className="inline-flex items-center rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-muted border border-border">
          {t('settings.comingSoon')}
        </span>
      </div>
    </div>
  );
}

function ConnectedPill() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success border border-success/30">
      {t('settings.connected')}
    </span>
  );
}

function GoogleIcon() {
  // Inlined "G" mark to avoid pulling another asset. Decorative — adjacent
  // text label provides the accessible name.
  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 22 22"
      aria-hidden="true"
      className="shrink-0 rounded-full border border-border bg-surface p-1.5"
    >
      <path
        d="M11 9.4v3.2h4.5a3.9 3.9 0 0 1-1.7 2.6l2.7 2.1c1.6-1.5 2.5-3.7 2.5-6.3 0-.6-.1-1.2-.2-1.7H11z"
        fill="#4285F4"
      />
      <path
        d="M5.5 12.9l-.7.5-2.3 1.8C3.9 17.8 7.2 20 11 20c2.7 0 5-.9 6.6-2.4l-2.7-2.1c-.8.5-1.7.8-3 .8a4.7 4.7 0 0 1-4.4-3.2v-.2z"
        fill="#34A853"
      />
      <path
        d="M2.5 6.8A8.9 8.9 0 0 0 1.5 11c0 1.5.4 2.9 1 4.2.6-.5 3-2.3 3-2.3a4.7 4.7 0 0 1-.3-1.7c0-.6.1-1.2.3-1.7L2.5 6.8z"
        fill="#FBBC05"
      />
      <path
        d="M11 5.5c1.5 0 2.8.5 3.8 1.5l2.4-2.4C15.6 3 13.5 2 11 2 7.2 2 3.9 4.2 2.5 6.8l3 2.3A4.7 4.7 0 0 1 11 5.5z"
        fill="#EA4335"
      />
    </svg>
  );
}
