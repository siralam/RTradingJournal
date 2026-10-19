/**
 * Tag color helpers.
 *
 * Tags carry a stored color (hex / rgb()). The chip renders that exact color
 * for the dot (soft) and the fill (solid). For solid fills we also compute a
 * contrasting text color (white on dark, original fg on light) so the label
 * stays readable across the full RGB space.
 *
 * If a tag has no stored color we fall back to a hash-derived OKLCH so chips
 * still look stable across renders.
 */

const HUE_DEFAULT = 230;
const FALLBACK_L = 0.65;
const FALLBACK_C = 0.15;

function hashStringToHue(s: string): number {
  if (s.length === 0) return HUE_DEFAULT;
  let h = 0;
  for (let i = 0; i < s.length; i += 1) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return ((h % 360) + 360) % 360;
}

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3)
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function parseRgbFn(s: string): [number, number, number] | null {
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function parseColor(color: string): [number, number, number] | null {
  return parseHex(color) ?? parseRgbFn(color);
}

/** sRGB → relative luminance (WCAG). */
function relativeLuminance(r: number, g: number, b: number): number {
  const t = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * t(r) + 0.7152 * t(g) + 0.0722 * t(b);
}

/**
 * Dark label for a light tag fill. A FIXED colour, not `var(--color-fg)`:
 * the tag's fill is the user's stored RGB and does not change with the
 * theme, but `--color-fg` turns light in dark mode — that would put light
 * text on a light fill. It is the light theme's page text colour, so
 * light mode looks exactly as before. `--neutral-950` is a primitive that
 * is the same in both themes.
 */
export const TAG_DARK_INK = 'var(--neutral-950)';

/**
 * Foreground color to use on top of a solid `rgb(r,g,b)` background.
 * Dark backgrounds → white; light backgrounds → dark ink. Depends only on
 * the fill, never on the page theme.
 */
function contrastFor(r: number, g: number, b: number): string {
  return relativeLuminance(r, g, b) < 0.5 ? '#ffffff' : TAG_DARK_INK;
}

export interface TagColors {
  /** CSS color string for the dot / border / solid fill. */
  fill: string;
  /** CSS color string for text rendered on top of the solid fill. */
  contrastFg: string;
}

/**
 * Resolve a tag's stored color into the two CSS values the chip needs.
 * - If `color` parses → exact RGB is preserved (no hue-only remapping).
 * - Otherwise → hashed-hue OKLCH fallback so chips stay stable per label.
 */
export function resolveTagColors(
  color: string | null | undefined,
  fallbackLabel?: string,
): TagColors {
  if (color) {
    const rgb = parseColor(color);
    if (rgb) {
      const [r, g, b] = rgb;
      return {
        fill: `rgb(${r}, ${g}, ${b})`,
        contrastFg: contrastFor(r, g, b),
      };
    }
  }
  const hue = fallbackLabel ? hashStringToHue(fallbackLabel) : HUE_DEFAULT;
  // Mid-luminance OKLCH → white reads well as contrast text.
  return {
    fill: `oklch(${FALLBACK_L} ${FALLBACK_C} ${hue})`,
    contrastFg: '#ffffff',
  };
}

/** Convenience: returns a style object ready to spread on a TagChip. */
export function tagColorStyle(
  color: string | null | undefined,
  fallbackLabel?: string,
): React.CSSProperties {
  const { fill, contrastFg } = resolveTagColors(color, fallbackLabel);
  return {
    ['--tag-color' as string]: fill,
    ['--tag-contrast-fg' as string]: contrastFg,
  };
}
