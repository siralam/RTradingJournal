import { useTranslation } from 'react-i18next';
import { FitText } from '../ds';

/**
 * Font size of the NAV value, in px. Deliberately the SAME size as a KPI
 * tile's number (`.ds-stat-value`), so the head reads as one of the family
 * instead of shouting over the row. Exported because `DashboardShimmer` has
 * to reserve exactly this much height — otherwise the headline number jumps
 * when the real data lands, which is the one thing the shimmer exists to
 * prevent. Two call sites that must change together, so they share one number.
 */
export const NAV_HEAD_FONT_PX = 23;

/** Line height of the value, matching `.ds-stat-value`. */
export const NAV_HEAD_LINE_HEIGHT = 1.1;

interface NavHeadProps {
  /** Already formatted + masked NAV, or the `--` gap string. */
  value: string;
  /** Base currency code, rendered as the small suffix chip. */
  currency: string;
  /** "5 min ago" — `null` when the data has never loaded. */
  relativeTime: string | null;
}

/**
 * Dashboard page head: NAV as the page's headline number, with the
 * last-fetched chip beside it.
 *
 * NAV used to be a KPI tile whose ONLY sub-line was that same fetch chip —
 * the tile therefore said nothing the row above it did not already say. It
 * keeps both behaviours the tile gave it: the caller passes a value that has
 * already been through the gap path (so a 503 shows `--`, never a stale
 * number), and the currency code still rides along as a suffix chip.
 *
 * Reading order is label → value → fetch chip, so a screen reader hears the
 * headline number right after its own label; CSS grid puts the chip back on
 * the first row visually (see `.ds-navhead` in globals.css).
 *
 * The `.ds-stat-*` classes are borrowed from the KPI tile ON PURPOSE — the
 * head must read as the same family. The coupling is real: a tile-driven
 * change to those three classes lands here too.
 */
export function NavHead({ value, currency, relativeTime }: NavHeadProps) {
  const { t } = useTranslation();

  return (
    <div className="ds-navhead">
      <span className="ds-stat-label ds-navhead-label">
        {t('dashboard.netAssetValue')}
      </span>
      {/* Its own full-width grid row, never a flex/grid item sized to its
          content: FitText shrinks by comparing the container's width against
          the text's, so a content-sized parent silently disables the shrink
          and the number overflows on a narrow phone instead. */}
      <div className="ds-navhead-value">
        <FitText maxFontSize={NAV_HEAD_FONT_PX} className="ds-stat-value">
          {value}
          <span className="ds-stat-ccy">{currency}</span>
        </FitText>
      </div>
      <span className="ds-navhead-meta">
        <span className="ds-navhead-meta-label">
          {t('dashboard.lastFetched')}
        </span>
        <span className="ds-navhead-meta-value">{relativeTime ?? '--'}</span>
      </span>
    </div>
  );
}
