import type { ReactNode } from 'react';
import { AlertTriangle, Info, XCircle } from 'lucide-react';

export type BannerTone = 'warning' | 'info' | 'danger';

export interface AnnouncementBannerProps {
  /** Visual weight. Defaults to `warning` — the most common case today. */
  tone?: BannerTone;
  /**
   * Localised screen-reader prefix naming the tone ("Warning", "Error", …).
   * Passed in because DS primitives here do not depend on i18next.
   */
  toneLabel?: string;
  /** Already-localised message content. */
  children: ReactNode;
}

const TONE_ICON: Record<BannerTone, typeof AlertTriangle> = {
  warning: AlertTriangle,
  info: Info,
  danger: XCircle,
};

/**
 * English fallback for the screen-reader tone prefix. DS primitives in this
 * repo are translation-free (none import i18next), so the localised strings
 * are passed IN by the caller via `toneLabel` — this constant only covers a
 * caller that supplies none.
 */
const TONE_LABEL_FALLBACK: Record<BannerTone, string> = {
  warning: 'Warning',
  info: 'Note',
  danger: 'Error',
};

/**
 * A single page-level announcement strip: an icon plus a short message.
 *
 * Colours come from the semantic `--color-{warning,info,destructive}*` tokens,
 * NOT raw Tailwind palette classes. That matters because those tokens have
 * dark-mode values while a hardcoded `bg-amber-50` does not — the older inline
 * banners this replaces stayed light-amber in dark mode.
 */
export function AnnouncementBanner({
  tone = 'warning',
  toneLabel,
  children,
}: AnnouncementBannerProps) {
  const Icon = TONE_ICON[tone];
  return (
    <div
      className={`ds-banner ds-banner--${tone}`}
      // `alert` asserts immediately; `status` is polite-queued. A danger-tone
      // announcement is the one a screen-reader user should not wait for.
      role={tone === 'danger' ? 'alert' : 'status'}
    >
      <Icon className="ds-banner-icon" aria-hidden="true" />
      {/* The tone is carried only by colour and an aria-hidden icon, so
          without this it reaches assistive tech as an unlabelled sentence. */}
      <span className="sr-only">
        {toneLabel ?? TONE_LABEL_FALLBACK[tone]}:{' '}
      </span>
      <span className="ds-banner-text">{children}</span>
    </div>
  );
}

export interface BannerItem {
  /** Stable key — also what a caller uses to add/remove one banner. */
  id: string;
  tone?: BannerTone;
  message: ReactNode;
}

export interface AnnouncementBannersProps {
  banners: BannerItem[];
  /** Localised tone prefixes; see `AnnouncementBannerProps.toneLabel`. */
  toneLabels?: Partial<Record<BannerTone, string>>;
}

/**
 * Stacked announcement strips. Deliberately a LIST rather than a single slot:
 * several conditions can be true at once (FX unavailable *and* a dead ticker,
 * say), and hiding one behind another would misreport the situation. Renders
 * nothing when the list is empty, so callers can drop it in unconditionally.
 */
export function AnnouncementBanners({
  banners,
  toneLabels,
}: AnnouncementBannersProps) {
  if (banners.length === 0) return null;
  return (
    <div className="ds-banner-stack">
      {banners.map((b) => (
        <AnnouncementBanner
          key={b.id}
          tone={b.tone}
          toneLabel={toneLabels?.[b.tone ?? 'warning']}
        >
          {b.message}
        </AnnouncementBanner>
      ))}
    </div>
  );
}
