import { useTranslation } from 'react-i18next';

/**
 * Decorative, `aria-hidden` skeleton of the populated dashboard (4 stat tiles +
 * a performance-chart area + tag bars), rendered blurred behind the first-run
 * hero so the empty state reads as "your dashboard is coming" — never as fake
 * data (no real numbers; values are masked skeleton bars). Mirrors the design's
 * `FRGhost`. Styling lives in the `.fr-*` block in globals.css.
 */
export function DashboardGhost() {
  const { t } = useTranslation();
  const statLabels = [
    t('dashboard.pnlDaily'),
    t('dashboard.pnlSinceInception'),
    t('dashboard.pnlYtd'),
    t('dashboard.exposure'),
  ];
  // Decorative tag-row bar widths (fraction of the track). Also serve as keys.
  const tagBarWidths = [0.92, 0.64, 0.41];

  return (
    <div className="fr-ghost" aria-hidden="true">
      <div className="fr-ghost-inner">
        {/* The page head above the tiles — the real dashboard has it, so the
            blurred backdrop must too, or the ghost is a shape the app never
            shows. */}
        <div className="fr-gh-head">
          <span className="fr-gh-label">{t('dashboard.netAssetValue')}</span>
          <span className="fr-skel fr-skel-head" />
        </div>
        <div className="fr-gh-stats">
          {statLabels.map((label) => (
            <div className="fr-gh-stat" key={label}>
              <span className="fr-gh-label">{label}</span>
              <span className="fr-skel fr-skel-val" />
              <span className="fr-skel fr-skel-sub" />
            </div>
          ))}
        </div>

        <div className="fr-gh-card">
          <div className="fr-gh-card-head">
            <span className="fr-gh-label">{t('dashboard.performance')}</span>
            <span
              className="fr-skel"
              style={{ width: 132, height: 24, borderRadius: 8 }}
            />
          </div>
          <svg
            className="fr-gh-area"
            viewBox="0 0 1000 220"
            preserveAspectRatio="none"
            fill="none"
          >
            <defs>
              <linearGradient id="frGhArea" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor="var(--color-primary)"
                  stopOpacity="0.18"
                />
                <stop
                  offset="100%"
                  stopColor="var(--color-primary)"
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            <path
              d="M0 168 C 90 150, 150 176, 230 150 C 320 120, 380 156, 470 118 C 560 80, 620 110, 710 78 C 800 46, 880 64, 1000 30 L 1000 220 L 0 220 Z"
              fill="url(#frGhArea)"
            />
            <path
              d="M0 168 C 90 150, 150 176, 230 150 C 320 120, 380 156, 470 118 C 560 80, 620 110, 710 78 C 800 46, 880 64, 1000 30"
              stroke="var(--color-primary)"
              strokeOpacity="0.5"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </svg>
        </div>

        <div className="fr-gh-card fr-gh-tags">
          {tagBarWidths.map((w) => (
            <div className="fr-gh-tag-row" key={w}>
              <span className="fr-skel fr-gh-pill" />
              <span
                className="fr-skel fr-gh-bar"
                style={{ width: `${w * 100}%` }}
              />
              <span
                className="fr-skel"
                style={{ height: 12, borderRadius: 999 }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
