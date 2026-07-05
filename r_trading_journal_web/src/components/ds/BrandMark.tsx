import { useId } from 'react';

/**
 * Brand mark — the R Trading Journal "Solid Ledger" logo glyph. The single
 * source of truth for the logo; consumed by the app header (`AppHeader`), the
 * dashboard first-run eyebrow, the onboarding card (`ObBrand`), and the admin
 * console header. Colour comes from the `className` (default `text-primary`);
 * the tile paints with `currentColor`, so on the app's light surface it reads
 * as a blue tile with the spine + R carved out to white. The browser
 * favicon/PWA icons (`public/favicon.svg` & friends) are generated to match
 * this exact look — if you change the glyph geometry below, regenerate them
 * with `scripts/generate-brand-icons.mjs` (it holds a mirror of this geometry).
 *
 * The mark is a solid rounded-square journal tile with the spine and an R
 * carved out as negative space (via a `mask`), and a faint trend line etched
 * behind the R. The mask/clip ids are namespaced with `useId()` so multiple
 * instances on one page never collide.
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
  const uid = useId();
  const clipId = `bm-clip-${uid}`;
  const maskId = `bm-mask-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="2.4" y="2.4" width="19.2" height="19.2" rx="4.4" />
        </clipPath>
        <mask id={maskId}>
          {/* everything visible by default */}
          <rect x="0" y="0" width="24" height="24" fill="white" />
          {/* trend line — grey stroke = etched at low depth (partial carve) */}
          <g
            fill="none"
            stroke="#909090"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            clipPath={`url(#${clipId})`}
          >
            <path d="M6 19.1 L9.6 14.6 L11.2 16.2 L20.9 7" />
            <path d="M18.8 7 H20.9 V9.1" />
          </g>
          {/* spine — black stroke = fully knocked out */}
          <line
            x1="6"
            y1="1.5"
            x2="6"
            y2="22.5"
            stroke="black"
            strokeWidth="1.6"
          />
          {/* the R — black stroke = fully knocked out */}
          <g
            fill="none"
            stroke="black"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M11.5 7.9 V16.9" />
            <path d="M11.5 7.9 H14.1 a2.6 2.6 0 0 1 0 5.2 H11.5" />
            <path d="M14.4 13.1 L17 16.9" />
          </g>
        </mask>
      </defs>
      <rect
        x="1.5"
        y="1.5"
        width="21"
        height="21"
        rx="5.2"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}
