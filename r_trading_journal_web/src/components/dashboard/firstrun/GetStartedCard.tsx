import type { LucideIcon } from 'lucide-react';
import { ArrowRight } from 'lucide-react';

/** Card hue — maps to the `.fr-card--*` tone classes (primary/secondary/accent). */
export type GetStartedTone = 'blue' | 'indigo' | 'purple';

export interface GetStartedCardProps {
  tone: GetStartedTone;
  /** Leading icon (lucide). */
  icon: LucideIcon;
  title: string;
  description: string;
  /** Small caption chips, e.g. ["Manual", "~1 min"]. */
  meta: string[];
  /**
   * Click handler. Omit for a non-routing card (e.g. a flow not built yet): the
   * card then renders as a NON-interactive `<div>` instead of a `<button>`, so
   * keyboard / screen-reader users are not trapped on a focusable control that
   * does nothing. It stays visually identical (the 3-card layout is preserved).
   */
  onClick?: () => void;
}

/**
 * One first-run "get started" CTA card: a tonal icon box, title, description,
 * caption chips, and a hover/focus-revealed arrow. Rendered as a `<button>`.
 * Tone drives the icon-box background, hover border, and arrow colour
 * (blue=primary, indigo=secondary, purple=accent). Styling lives in the
 * `.fr-*` block in globals.css; composed by `FirstRunDashboard`.
 */
export function GetStartedCard({
  tone,
  icon: Icon,
  title,
  description,
  meta,
  onClick,
}: GetStartedCardProps) {
  const className = `fr-card fr-card--${tone}`;
  const inner = (
    <>
      <span className="fr-card-ico">
        <Icon size={21} aria-hidden="true" />
      </span>
      <span className="fr-card-main">
        <span className="fr-card-title">{title}</span>
        <span className="fr-card-desc">{description}</span>
        {meta.length > 0 && (
          <span className="fr-card-meta">
            {meta.map((m) => (
              <span className="fr-meta-chip" key={m}>
                {m}
              </span>
            ))}
          </span>
        )}
      </span>
      <span className="fr-card-go">
        <ArrowRight size={16} aria-hidden="true" />
      </span>
    </>
  );

  // Non-routing variant: a plain container, not a focusable button — so a
  // keyboard / screen-reader user is never presented with an actionable control
  // that does nothing. Visually identical (same `.fr-card` classes).
  if (!onClick) {
    return <div className={className}>{inner}</div>;
  }

  return (
    <button type="button" className={className} onClick={onClick}>
      {inner}
    </button>
  );
}
