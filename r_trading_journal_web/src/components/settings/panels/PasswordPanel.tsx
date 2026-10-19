import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useAuthProfile,
  useChangePassword,
  useSignOutOtherSessions,
} from '../../../hooks';
import { useDialog } from '../../DialogProvider';
import { Input } from '../../ds-primitives/input';
import { Button } from '../../ds-primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ds-primitives/dialog';
import { PanelCard, PanelLayout } from '../PanelLayout';
import { Field, FieldDivider } from '../Field';
import { SettingsShimmer } from '../../LoadingShimmers';
import { ApiError, loginWithOptionalToken } from '../../../utils/api';
import { GoogleSignInButton } from '../../GoogleSignInButton';
import { isGoogleConfigured } from '../../../utils/google';
import { useAuthContext } from '../../../auth-context';

// Mirrors the backend's `MIN_PASSWORD_LENGTH` — kept in sync by hand. Any
// stricter rule (letter + digit + special character) is enforced server-side
// and surfaced verbatim via the ApiError message when the user submits.
const MIN_PASSWORD_LENGTH = 8;

export function PasswordPanel() {
  const profileQuery = useAuthProfile();

  if (profileQuery.isLoading || !profileQuery.data) {
    return <SettingsShimmer />;
  }

  const hasPassword = profileQuery.data.hasPassword;
  const email = profileQuery.data.email;
  return hasPassword ? (
    <ChangePasswordPanel email={email} />
  ) : (
    <SetInitialPasswordPanel />
  );
}

/**
 * Initial-password set for Google-only users. Backend's `change-password`
 * accepts `{ newPassword, idToken }` when `currentPassword` is unavailable
 * and re-verifies the Google ID token against the user's linked identity —
 * so the "sensitive-action" gate is the fresh GIS click instead of the
 * (non-existent) current password. The user types both password fields,
 * then clicks the Google button; the click IS the submit.
 *
 * If `VITE_GOOGLE_CLIENT_ID` is not configured, falls back to an
 * informational notice because there is no way to obtain the token.
 */
function SetInitialPasswordPanel() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const changePassword = useChangePassword();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const dirty = newPassword !== '' || confirmPassword !== '';
  const matches = newPassword === confirmPassword;
  const longEnough = newPassword.length >= MIN_PASSWORD_LENGTH;
  const showMismatch = confirmPassword !== '' && !matches;
  const ready = longEnough && matches && !changePassword.isPending;

  const reset = () => {
    setNewPassword('');
    setConfirmPassword('');
  };

  const onGoogleToken = (idToken: string) => {
    if (!ready) return;
    changePassword.mutate(
      { newPassword, idToken },
      {
        onSuccess: () => {
          reset();
          void dialog.success(t('settings.passwordSetSuccess'));
        },
        onError: (err) => {
          const message =
            err instanceof ApiError && err.message
              ? err.message
              : t('settings.passwordChangeFailed');
          void dialog.error(message);
        },
      },
    );
  };

  const onGoogleError = (err: Error) => {
    void dialog.error(err.message || t('settings.passwordChangeFailed'));
  };

  return (
    <PanelLayout
      title={t('settings.navPassword')}
      sub={t('settings.passwordSetInitialSub')}
      dirty={dirty}
      saving={changePassword.isPending}
      // Submission happens via the Google button — there is no separate Save
      // path, so the save bar is hidden. The unsaved-guard still fires on
      // dirty fields (handled inside PanelLayout regardless of bar visibility).
      hideSaveBar
    >
      <PanelCard>
        <div className="text-sm text-fg">
          {t('settings.passwordSetInitialIntro')}
        </div>
      </PanelCard>

      <PanelCard>
        <Field
          label={t('settings.newPassword')}
          htmlFor="settings-new-password"
          hint={t('settings.passwordPolicyHint', {
            min: MIN_PASSWORD_LENGTH,
          })}
        >
          <Input
            id="settings-new-password"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </Field>

        <FieldDivider />

        <Field
          label={t('settings.confirmNewPassword')}
          htmlFor="settings-confirm-password"
          hint={
            showMismatch ? (
              <span className="text-destructive">
                {t('settings.passwordMismatch')}
              </span>
            ) : undefined
          }
        >
          <Input
            id="settings-confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            aria-invalid={showMismatch || undefined}
          />
        </Field>
      </PanelCard>

      <PanelCard>
        <div className="text-sm font-medium text-fg">
          {t('settings.passwordSetVerifyTitle')}
        </div>
        <div className="mt-1 text-xs text-fg-muted">
          {t('settings.passwordSetVerifyHint')}
        </div>
        <div className="mt-3">
          {!isGoogleConfigured() ? (
            <div className="text-xs text-fg-muted">
              {t('auth.googleSignInNotConfigured')}
            </div>
          ) : !ready ? (
            // Only render the GIS button when the form is valid. The button
            // is an iframe whose focusable element we can't truly disable, so
            // the only correct gate is "not mounted yet".
            <div className="text-xs text-fg-muted">
              {t('settings.passwordSetVerifyNotReady', {
                min: MIN_PASSWORD_LENGTH,
              })}
            </div>
          ) : (
            <GoogleSignInButton
              onToken={onGoogleToken}
              onError={onGoogleError}
              text="continue_with"
            />
          )}
        </div>
      </PanelCard>
    </PanelLayout>
  );
}

function ChangePasswordPanel({ email }: { email: string }) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const { rotateToken } = useAuthContext();
  const changePassword = useChangePassword();
  const [isReauth, setIsReauth] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const dirty =
    currentPassword !== '' || newPassword !== '' || confirmPassword !== '';
  const matches = newPassword === confirmPassword;
  const longEnough = newPassword.length >= MIN_PASSWORD_LENGTH;
  // Show the mismatch hint only when the user has typed something in confirm —
  // otherwise it would flash on every keystroke into newPassword.
  const showMismatch = confirmPassword !== '' && !matches;

  const busy = changePassword.isPending || isReauth;
  const canSubmit = !!currentPassword && longEnough && matches && !busy;

  const reset = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const onSave = () => {
    if (!canSubmit) return;
    changePassword.mutate(
      { currentPassword, newPassword },
      {
        onSuccess: () => {
          // Backend bumps `passwordChangedAt`, invalidating EVERY session
          // including this one (CLAUDE.md). Re-login synchronously with the
          // new password to get a fresh JWT before any next request 401s
          // and triggers a forced logout via `useAuth.onUnauthorized`.
          setIsReauth(true);
          loginWithOptionalToken({ email, password: newPassword })
            .then((res) => {
              rotateToken(res.accessToken);
              reset();
              void dialog.success(t('settings.passwordChangedSuccess'));
            })
            .catch(() => {
              // Re-login failed (rare — network blip, or backend rejected
              // the just-set password for some reason). The user's next
              // request will 401 and they'll be bounced to /login. Tell
              // them what happened instead of silent rug-pull.
              void dialog.error(t('settings.passwordChangedReauthFailed'));
            })
            .finally(() => {
              setIsReauth(false);
            });
        },
        onError: (err) => {
          const message =
            err instanceof ApiError && err.message
              ? err.message
              : t('settings.passwordChangeFailed');
          void dialog.error(message);
        },
      },
    );
  };

  return (
    <PanelLayout
      title={t('settings.navPassword')}
      sub={t('settings.passwordPanelSub')}
      dirty={dirty}
      saving={busy}
      onSave={onSave}
      onDiscard={reset}
      primaryLabel={t('settings.passwordUpdatePrimary')}
    >
      <PanelCard>
        <Field
          label={t('settings.currentPassword')}
          htmlFor="settings-current-password"
        >
          <Input
            id="settings-current-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </Field>

        <FieldDivider />

        <Field
          label={t('settings.newPassword')}
          htmlFor="settings-new-password"
          hint={t('settings.passwordPolicyHint', {
            min: MIN_PASSWORD_LENGTH,
          })}
        >
          <Input
            id="settings-new-password"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </Field>

        <FieldDivider />

        <Field
          label={t('settings.confirmNewPassword')}
          htmlFor="settings-confirm-password"
          hint={
            showMismatch ? (
              <span className="text-destructive">
                {t('settings.passwordMismatch')}
              </span>
            ) : undefined
          }
        >
          <Input
            id="settings-confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            aria-invalid={showMismatch || undefined}
          />
        </Field>
      </PanelCard>

      <SignOutOtherSessionsCard />
    </PanelLayout>
  );
}

function SignOutOtherSessionsCard() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const { rotateToken } = useAuthContext();
  const signOut = useSignOutOtherSessions();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');

  const onOpenChange = (next: boolean) => {
    // Block close while a sign-out is in flight; otherwise the mutation
    // continues with no UI and surfaces its error toast against an empty
    // background. Cancel button + Escape are also gated by `disabled`.
    if (!next && signOut.isPending) return;
    setOpen(next);
    if (!next) setPassword('');
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!password || signOut.isPending) return;
    signOut.mutate(password, {
      onSuccess: (data) => {
        // Caller is responsible for rotating the token (see hook docstring).
        // Atomic three-way update — localStorage, api module, React state —
        // keeps the calling session alive past `sessionsRevokedAt`.
        rotateToken(data.accessToken);
        setOpen(false);
        setPassword('');
        void dialog.success(t('settings.signOutOtherSessionsSuccess'));
      },
      onError: (err) => {
        const message =
          err instanceof ApiError && err.message
            ? err.message
            : t('settings.signOutOtherSessionsFailed');
        void dialog.error(message);
      },
    });
  };

  return (
    <>
      <PanelCard quiet>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-medium text-fg">
              {t('settings.signOutOtherSessionsTitle')}
            </div>
            <div className="mt-1 text-xs text-fg-muted">
              {t('settings.signOutOtherSessionsDescription')}
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setOpen(true)}
            className="shrink-0"
          >
            {t('settings.signOutOtherSessionsAction')}
          </Button>
        </div>
      </PanelCard>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <form onSubmit={onSubmit}>
            <DialogHeader>
              <DialogTitle>
                {t('settings.signOutOtherSessionsConfirmTitle')}
              </DialogTitle>
              <DialogDescription>
                {t('settings.signOutOtherSessionsConfirmDescription')}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4">
              <Field
                label={t('settings.currentPassword')}
                htmlFor="settings-sign-out-password"
              >
                <Input
                  id="settings-sign-out-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                />
              </Field>
            </div>
            <DialogFooter className="mt-5">
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                disabled={signOut.isPending}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={!password || signOut.isPending}
              >
                {signOut.isPending
                  ? t('common.saving')
                  : t('settings.signOutOtherSessionsAction')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
