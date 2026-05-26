import { AlertCircle, Info, Lock } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '../../ds-primitives/utils';

export type ObBannerVariant = 'info' | 'error' | 'lock';

interface ObBannerProps {
  variant: ObBannerVariant;
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}

const VARIANT_STYLES: Record<ObBannerVariant, string> = {
  info: 'bg-info-soft text-fg [&_[data-ob-icon]]:text-info',
  error: 'bg-destructive-soft text-fg [&_[data-ob-icon]]:text-destructive',
  lock: 'bg-warning-soft text-fg [&_[data-ob-icon]]:text-warning',
};

const VARIANT_ICONS: Record<ObBannerVariant, typeof AlertCircle> = {
  info: Info,
  error: AlertCircle,
  lock: Lock,
};

/**
 * Single banner component that renders one of three onboarding contexts:
 * informational (neutral / blue), error (destructive / red), or lock
 * (warning / amber). The icon is implied by the variant — callers don't
 * pass it because every banner type has exactly one canonical icon.
 *
 * Accessibility: `error` and `lock` carry `role="alert"` so screen
 * readers announce them when they appear mid-flow. `info` is a passive
 * notice — no live-region role, so it doesn't get re-announced on every
 * screen entry.
 */
export function ObBanner({
  variant,
  title,
  children,
  className,
}: ObBannerProps) {
  const Icon = VARIANT_ICONS[variant];
  const role = variant === 'error' || variant === 'lock' ? 'alert' : undefined;
  return (
    <div
      role={role}
      className={cn(
        'flex items-start gap-2.5 rounded-md px-3 py-2.5 text-sm',
        VARIANT_STYLES[variant],
        className,
      )}
    >
      <span data-ob-icon className="mt-0.5 inline-flex shrink-0">
        <Icon size={16} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        {title ? (
          <div className="mb-0.5 font-semibold leading-tight">{title}</div>
        ) : null}
        <div className="leading-snug">{children}</div>
      </div>
    </div>
  );
}
