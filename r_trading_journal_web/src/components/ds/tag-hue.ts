/**
 * Tag hue helpers.
 *
 * Tags in the design system carry a stored color (any CSS-acceptable string —
 * hex, rgb, name). The chip renders with an OKLCH lightness/chroma fixed by
 * the design tokens and only the HUE varies. This file derives a 0–360 hue
 * value either from a parsed RGB color or, as a fallback, from a hash of the
 * tag's label so chips look stable across renders.
 */

const HUE_DEFAULT = 230;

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

/** RGB (0-255) → hue (0-360) using the standard HSL formula. */
function rgbToHue(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  if (d === 0) return 0;
  let h: number;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return Math.round(h);
}

/**
 * Resolve a hue (0–360) to use as `--tag-hue`.
 * Priority: parse `color` as RGB/hex → hash `fallbackLabel` → default 230.
 */
export function resolveTagHue(
  color: string | null | undefined,
  fallbackLabel?: string,
): number {
  if (color) {
    const rgb = parseHex(color) ?? parseRgbFn(color);
    if (rgb) return rgbToHue(rgb[0], rgb[1], rgb[2]);
  }
  if (fallbackLabel) return hashStringToHue(fallbackLabel);
  return HUE_DEFAULT;
}

/** Convenience: returns a style object ready to spread on a TagChip. */
export function tagHueStyle(
  color: string | null | undefined,
  fallbackLabel?: string,
): React.CSSProperties {
  return {
    ['--tag-hue' as string]: String(resolveTagHue(color, fallbackLabel)),
  };
}
