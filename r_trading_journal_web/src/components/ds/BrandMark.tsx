/**
 * Brand mark — the R Trading Journal wave-and-dot logo glyph. The single
 * source of truth for the logo; consumed by the app header (`AppHeader`) and
 * the dashboard first-run eyebrow. Colour comes from the `className` (default
 * `text-primary`); the glyph paints with `currentColor`, so a wrapper that
 * sets `color` (e.g. the first-run `.fr-mark` box) tints it too.
 */
export interface BrandMarkProps {
  /** Square px size of the SVG. */
  size?: number;
  /** Tailwind class controlling the glyph colour. */
  className?: string;
}

export function BrandMark({
  size = 24,
  className = 'text-primary',
}: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M4 22 C 9 22, 11 6, 16 6 C 21 6, 23 22, 28 22"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="16" cy="14" r="2.4" fill="currentColor" />
    </svg>
  );
}
