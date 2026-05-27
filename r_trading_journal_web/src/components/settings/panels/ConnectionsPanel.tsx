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
        // Route by structured `code` first so we get localized copy.
        // Falls back to the backend's English `message` (still 1000×
        // better than a generic "failed" toast for unrecognised codes).
        let message = t('settings.googleConnectFailed');
        if (err instanceof ApiError) {
          const details =
            err.details && typeof err.details === 'object'
              ? (err.details as { code?: string })
              : {};
          if (details.code === 'GOOGLE_ALREADY_LINKED_OTHER_USER') {
            message = t('auth.googleAlreadyLinkedOtherUser');
          } else if (details.code === 'GOOGLE_ALREADY_LINKED_THIS_USER') {
            message = t('auth.googleAlreadyLinkedThisUser');
          } else if (err.message) {
            message = err.message;
          }
        }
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
  // Official Google "G" logo paths from Google's brand guidelines (48×48
  // grid). Decorative — adjacent text label provides the accessible name.
  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 48 48"
      aria-hidden="true"
      className="shrink-0 rounded-full border border-border bg-surface p-1.5"
    >
      <path
        fill="#FFC107"
        d="M43.611,20.083H42V20H24v8h11.303c-1.649,4.657-6.08,8-11.303,8c-6.627,0-12-5.373-12-12c0-6.627,5.373-12,12-12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C12.955,4,4,12.955,4,24c0,11.045,8.955,20,20,20c11.045,0,20-8.955,20-20C44,22.659,43.862,21.35,43.611,20.083z"
      />
      <path
        fill="#FF3D00"
        d="M6.306,14.691l6.571,4.819C14.655,15.108,18.961,12,24,12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C16.318,4,9.656,8.337,6.306,14.691z"
      />
      <path
        fill="#4CAF50"
        d="M24,44c5.166,0,9.86-1.977,13.409-5.192l-6.19-5.238C29.211,35.091,26.715,36,24,36c-5.202,0-9.619-3.317-11.283-7.946l-6.522,5.025C9.505,39.556,16.227,44,24,44z"
      />
      <path
        fill="#1976D2"
        d="M43.611,20.083H42V20H24v8h11.303c-0.792,2.237-2.231,4.166-4.087,5.571c0.001-0.001,0.002-0.001,0.003-0.002l6.19,5.238C36.971,39.205,44,34,44,24C44,22.659,43.862,21.35,43.611,20.083z"
      />
    </svg>
  );
}
