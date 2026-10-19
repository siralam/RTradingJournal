import type {
  SupportRequestCategory,
  SupportRequestType,
} from '../../utils/api';

/**
 * Client-side mirrors of the server's limits (`support.constants.ts`).
 *
 * Counted in CODE POINTS, matching the server exactly: `class-validator`'s
 * @MaxLength delegates to validator.js `isLength`, which discounts surrogate
 * pairs, and Postgres `varchar(n)` counts code points too. So the counter must
 * use `countCodePoints`, NOT `value.length` — the naive length counts UTF-16
 * code units and would report 240 for 120 emoji the server would accept.
 * Grapheme counting (`Intl.Segmenter`) is wrong in the unsafe direction: a ZWJ
 * family emoji is 1 grapheme but 5 code points, so the counter would let the
 * user submit text the server then rejects.
 */
export const TITLE_MAX = 120;
export const CONTENT_MAX = 4000;
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

/** The image types the server accepts, judged there by magic bytes. */
export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Length in Unicode code points — the unit every layer of this feature uses. */
export function countCodePoints(value: string): number {
  return [...value].length;
}

export const SUPPORT_TYPES: SupportRequestType[] = ['HELP', 'FEEDBACK'];

export const SUPPORT_CATEGORIES: SupportRequestCategory[] = [
  'BUG',
  'DATA',
  'ACCOUNT',
  'FEATURE_REQUEST',
  'OTHER',
];

export type ScreenshotRejection = 'TOO_LARGE' | 'WRONG_TYPE';

/**
 * Pre-checks a chosen file so the user is told before a 5 MiB round-trip.
 * The server remains the real gate — it re-checks the size and identifies the
 * type from the file's magic bytes, not from what the browser reports here.
 */
export function rejectScreenshot(file: File): ScreenshotRejection | null {
  if (file.size > MAX_SCREENSHOT_BYTES) return 'TOO_LARGE';
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) return 'WRONG_TYPE';
  return null;
}
