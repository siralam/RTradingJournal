/**
 * Shared password policy — the source of truth for the onboarding
 * strength meter and any future client-side password validation.
 *
 * Must stay in lockstep with the backend's
 * `src/common/validators/is-strong-password.validator.ts`. If you change
 * either constant or regex here, mirror the change there (and vice versa)
 * in the same commit — divergence means the meter says "Strong" while the
 * backend rejects with a 400.
 *
 * Allowed-specials set is intentionally wider than the design's narrower
 * UI checklist set (per ONBOARDING_REVAMP_PROGRESS.md "Open questions" §1
 * — backend stays wider so pre-revamp accounts aren't regressed). The
 * checklist label in the UI just says "A special character"; the regex
 * here is what decides validity.
 */

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export const ALLOWED_SPECIAL_CHARS = `!@#$%^&*()_+-=[]{};':"\\|,.<>/?~\``;

const escapeForCharClass = (s: string) => s.replace(/[\\\]\-^]/g, '\\$&');

export const LETTER_RE = /[A-Za-z]/;
export const DIGIT_RE = /\d/;
export const SPECIAL_RE = new RegExp(
  `[${escapeForCharClass(ALLOWED_SPECIAL_CHARS)}]`,
);
export const ALLOWED_CHAR_RE = new RegExp(
  `^[A-Za-z0-9${escapeForCharClass(ALLOWED_SPECIAL_CHARS)}]+$`,
);

export interface PasswordChecks {
  len: boolean;
  letter: boolean;
  digit: boolean;
  special: boolean;
}

export type PasswordStrengthLabel = '' | 'weak' | 'fair' | 'good' | 'strong';

export interface PasswordStrength {
  /** 0-4: number of satisfied rules. 0 when empty. */
  score: 0 | 1 | 2 | 3 | 4;
  /** Translation-key suffix to render. Empty string when no input. */
  label: PasswordStrengthLabel;
  checks: PasswordChecks;
  tooLong: boolean;
  hasDisallowedChar: boolean;
  /** True iff every rule passes and no hard-fail flag is set. */
  valid: boolean;
}

/**
 * Live strength scorer. Pure: same input always yields same output.
 *
 * `tooLong` and `hasDisallowedChar` are surfaced separately from `score`
 * because they're hard-fails the UI displays as inline errors rather
 * than degrading the strength bar.
 */
export function scorePassword(password: string): PasswordStrength {
  const pw = password ?? '';
  const checks: PasswordChecks = {
    len: pw.length >= MIN_PASSWORD_LENGTH,
    letter: LETTER_RE.test(pw),
    digit: DIGIT_RE.test(pw),
    special: SPECIAL_RE.test(pw),
  };
  const tooLong = pw.length > MAX_PASSWORD_LENGTH;
  const hasDisallowedChar = pw.length > 0 && !ALLOWED_CHAR_RE.test(pw);
  const metCount = (
    [checks.len, checks.letter, checks.digit, checks.special] as const
  ).filter(Boolean).length as 0 | 1 | 2 | 3 | 4;

  const labels: PasswordStrengthLabel[] = [
    '',
    'weak',
    'fair',
    'good',
    'strong',
  ];
  const score = pw.length === 0 ? 0 : metCount;
  return {
    score,
    label: labels[score],
    checks,
    tooLong,
    hasDisallowedChar,
    valid: metCount === 4 && !tooLong && !hasDisallowedChar,
  };
}

/**
 * Strict boolean check mirroring the backend's `isStrongPassword`. Use
 * this for "can I submit?" gates; use `scorePassword` for the live meter.
 */
export function isStrongPassword(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length < MIN_PASSWORD_LENGTH) return false;
  if (value.length > MAX_PASSWORD_LENGTH) return false;
  if (!ALLOWED_CHAR_RE.test(value)) return false;
  if (!LETTER_RE.test(value)) return false;
  if (!DIGIT_RE.test(value)) return false;
  if (!SPECIAL_RE.test(value)) return false;
  return true;
}

/**
 * Whether the "confirm password" field matches. An empty confirm field is
 * neither a match nor a mismatch yet — the form shows nothing for it.
 */
export function confirmMatches(password: string, confirm: string): boolean {
  return confirm.length > 0 && confirm === password;
}
