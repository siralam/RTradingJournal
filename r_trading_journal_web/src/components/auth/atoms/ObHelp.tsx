import { AlertCircle, Check, Info } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '../../ds-primitives/utils';

export type ObHelpTone = 'neutral' | 'error' | 'success';

interface ObHelpProps {
  tone?: ObHelpTone;
  children: ReactNode;
  className?: string;
}

const TONE_STYLES: Record<ObHelpTone, string> = {
  neutral: 'text-fg-muted',
  error: 'text-destructive',
  success: 'text-success',
};

const TONE_ICONS: Record<ObHelpTone, typeof AlertCircle> = {
  neutral: Info,
  error: AlertCircle,
  success: Check,
};

/**
 * Inline help row rendered directly under an input field. The icon is
 * implied by the tone — same rule as ObBanner: each tone has exactly one
 * canonical icon, so callers pass tone (not icon) and don't need to
 * remember which one.
 */
export function ObHelp({ tone = 'neutral', children, className }: ObHelpProps) {
  const Icon = TONE_ICONS[tone];
  // `error` tone is announced as a live region so screen readers surface
  // validation problems immediately. `neutral` and `success` are passive
  // hints / confirmations and don't need to interrupt.
  const role = tone === 'error' ? 'alert' : undefined;
  return (
    <div
      role={role}
      className={cn(
        'mt-1.5 flex items-start gap-1.5 text-xs leading-snug',
        TONE_STYLES[tone],
        className,
      )}
    >
      <Icon size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}
