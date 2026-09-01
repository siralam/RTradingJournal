import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ImageOff, Paperclip } from 'lucide-react';
import { useUserTimezone } from '@/hooks';
import { useAdminSupportAttachment, useAdminSupportRequest } from '../useAdmin';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ds-primitives/dialog';
import { Badge } from '@/components/ds-primitives/badge';
import { ErrorState } from '@/components/ErrorState';
import { errorReferenceCode } from '@/utils/api';
import { formatDateTime } from '@/utils/datetime';

/** Human-readable size for the attachment line. Display-only. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface SupportRequestDialogProps {
  /**
   * The selected request. Deliberately NOT cleared when the dialog closes —
   * `open` alone drives visibility. Radix keeps the content mounted while it
   * animates out, so nulling the id on close would swap the content for a
   * loading skeleton mid-dismissal.
   */
  requestId: string | null;
  open: boolean;
  onClose: () => void;
}

/** One labelled line of captured context. */
function ContextRow({ label, value }: { label: string; value: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
      <span className="text-xs text-fg-muted sm:w-32 sm:shrink-0">{label}</span>
      {/* Explicit "none" for absent, never a fabricated value that reads as
          real data (convention #14). */}
      <span className="text-xs text-fg break-all">
        {value ?? t('common.none')}
      </span>
    </div>
  );
}

/**
 * The screenshot, if there is one.
 *
 * The bytes come from the API (which proxies them out of the bucket) and are
 * rendered from an object URL. Not a presigned URL in an `<img src>`: the
 * console's CSP is `img-src 'self' data: blob:` and cannot name the bucket's
 * origin, because that origin is runtime configuration while the policy is
 * baked into the nginx image at build time (ADR-74). Getting this wrong fails
 * ONLY in production — `vite dev` serves no CSP header at all.
 */
function Attachment({ requestId }: { requestId: string }) {
  const { t } = useTranslation();
  const blobQuery = useAdminSupportAttachment(requestId);
  const blob = blobQuery.data;
  // Derived rather than set in an effect: an effect calling setState here
  // would render once without the image and again with it, for a value that
  // is a pure function of the blob.
  //
  // The trade: useMemo is not a commit-phase hook, so a render React discards
  // creates a URL the cleanup below never revokes. Accepted — the admin app
  // mounts without StrictMode, so there is no double-invoke, and the leak
  // would be one blob per discarded render of an already-open dialog.
  const objectUrl = useMemo(
    () => (blob ? URL.createObjectURL(blob) : null),
    [blob],
  );

  useEffect(() => {
    if (!objectUrl) return;
    // An un-revoked object URL pins the image bytes in memory for the life of
    // the tab.
    return () => URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  if (blobQuery.isLoading) {
    return <div className="h-40 animate-pulse rounded-lg bg-surface-sunken" />;
  }
  if (blobQuery.isError) {
    return (
      <div className="flex items-center gap-2 text-sm text-fg-muted">
        <ImageOff className="h-4 w-4 shrink-0" />
        <span>{t('admin.supportAttachmentUnavailable')}</span>
      </div>
    );
  }
  if (!objectUrl) {
    return <div className="h-40 animate-pulse rounded-lg bg-surface-sunken" />;
  }

  return (
    <img
      src={objectUrl}
      alt={t('admin.supportAttachmentAlt')}
      className="max-h-80 w-auto rounded-lg border border-border"
    />
  );
}

export function SupportRequestDialog({
  requestId,
  open,
  onClose,
}: SupportRequestDialogProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const requestQuery = useAdminSupportRequest(requestId);
  const request = requestQuery.data;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {/* `sm:` prefixed so the base `.ds-dialog-content` max-width (which
          keeps side gutters on a phone) is not overridden at every breakpoint,
          matching UserDetailDialog / RoleFormDialog. */}
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('admin.supportDetailTitle')}</DialogTitle>
        </DialogHeader>

        {requestQuery.isError ? (
          <ErrorState
            title={t('admin.supportDetailErrorTitle')}
            code={errorReferenceCode(requestQuery.error)}
            onRetry={() => void requestQuery.refetch()}
          />
        ) : !request ? (
          // Also the close path: `requestId` is deliberately retained, so
          // the cached row keeps rendering while Radix animates out instead
          // of flashing this skeleton over the content being dismissed.
          <div className="space-y-3">
            <div className="h-5 w-2/3 animate-pulse rounded bg-surface-sunken" />
            <div className="h-24 animate-pulse rounded bg-surface-sunken" />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={request.type === 'HELP' ? 'default' : 'secondary'}
              >
                {t(`support.type.${request.type}`)}
              </Badge>
              <Badge variant="outline">
                {t(`support.category.${request.category}`)}
              </Badge>
              <span className="text-xs text-fg-muted">
                {formatDateTime(request.createdAt, tz)}
              </span>
            </div>

            <div>
              <h3 className="text-base font-semibold text-fg">
                {request.title}
              </h3>
              <p className="text-xs text-fg-muted">{request.userEmail}</p>
            </div>

            {/* Plain text. User-controlled content is never rendered as HTML
                and never auto-linkified. */}
            <p className="whitespace-pre-wrap break-words text-sm text-fg">
              {request.content}
            </p>

            {request.attachment === 'FAILED' && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning-fg"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                {/* The submitter was TOLD it failed, so their message may
                    still refer to an image that does not exist. */}
                <span>{t('admin.supportAttachmentFailed')}</span>
              </div>
            )}

            {request.attachment === 'STORED' && requestId && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs text-fg-muted">
                  <Paperclip className="h-3.5 w-3.5" />
                  <span>{request.attachmentMimeType}</span>
                  {request.attachmentBytes !== null && (
                    <span>{formatBytes(request.attachmentBytes)}</span>
                  )}
                </div>
                <Attachment requestId={requestId} />
              </div>
            )}

            <div className="space-y-1 border-t border-border pt-3">
              {/* Both are client-supplied: shown verbatim, never parsed. */}
              <ContextRow
                label={t('admin.supportAppVersion')}
                value={request.appVersion}
              />
              <ContextRow
                label={t('admin.supportUserAgent')}
                value={request.userAgent}
              />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
