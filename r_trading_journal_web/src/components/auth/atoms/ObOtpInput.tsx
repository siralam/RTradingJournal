import {
  useEffect,
  useRef,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '../../ds-primitives/utils';

interface ObOtpInputProps {
  value: string;
  onChange: (value: string) => void;
  /**
   * Fires once when the value transitions from <LENGTH to LENGTH chars.
   * Will NOT re-fire if a 6-char value is mutated in place — protects
   * the caller against accidental duplicate submission.
   */
  onComplete?: (value: string) => void;
  disabled?: boolean;
  /** When true, the boxes paint in error chrome. */
  hasError?: boolean;
  /**
   * When true, all boxes are disabled and rendered with a faded look
   * (for the locked state — the parent shows the lock banner above).
   */
  locked?: boolean;
  /**
   * Auto-focus the first empty box on mount, on unlock, and when the
   * parent clears the value to empty (e.g. after a failed verify).
   * Defaults to true.
   */
  autoFocus?: boolean;
}

const LENGTH = 6;
const sanitize = (raw: string) => raw.replace(/\D/g, '').slice(0, LENGTH);

/**
 * 6-segment numeric OTP input. Handles single-character typing,
 * backspace (deletes previous box's character and moves focus left),
 * paste (distributes across boxes from the focused index), and
 * auto-submission via `onComplete` when the 6th digit lands.
 *
 * Owns only the focus index internally — the digits themselves are
 * controlled by the caller via `value` / `onChange`.
 */
export function ObOtpInput({
  value,
  onChange,
  onComplete,
  disabled,
  hasError,
  locked,
  autoFocus = true,
}: ObOtpInputProps) {
  const { t } = useTranslation();
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  // Refs track previous state across renders so we can detect external
  // transitions (mount, unlock, parent-driven value clear) without
  // re-triggering on every keystroke.
  const prevLockedRef = useRef<boolean>(Boolean(locked));
  // Persists the last 6-char value we already fired onComplete for, so a
  // 6-char value mutated in place doesn't re-fire. Reset to null whenever
  // the value drops below LENGTH (user backspaces / parent clears).
  const lastFiredValueRef = useRef<string | null>(null);

  const isEmpty = value === '';
  useEffect(() => {
    const wasLocked = prevLockedRef.current;
    prevLockedRef.current = Boolean(locked);
    if (!autoFocus || locked) return;
    const justUnlocked = wasLocked && !locked;
    // Refocus on: initial mount with empty value, parent-driven clear
    // (isEmpty true), or unlock — regardless of value at unlock time.
    if (isEmpty || justUnlocked) {
      const idx = Math.min(value.length, LENGTH - 1);
      refs.current[idx]?.focus();
    }
    // `value` intentionally in deps to read latest length on unlock; the
    // early-return covers normal typing so it isn't a refocus-per-keystroke.
  }, [autoFocus, locked, isEmpty, value]);

  const cells = Array.from({ length: LENGTH }, (_, i) => value[i] ?? '');
  const isDisabled = disabled || locked;

  // Fire onComplete only when the post-sanitisation value reaches LENGTH
  // AND we haven't already fired for that exact value. Using a ref (not
  // closure-captured `value.length`) makes the dedupe robust under React's
  // batched updates and any future concurrent rendering.
  const commit = (next: string) => {
    const safe = sanitize(next);
    onChange(safe);
    if (safe.length < LENGTH) {
      lastFiredValueRef.current = null;
    } else if (lastFiredValueRef.current !== safe) {
      lastFiredValueRef.current = safe;
      onComplete?.(safe);
    }
  };

  const handleChange = (idx: number, e: ChangeEvent<HTMLInputElement>) => {
    const target = e.target.value;
    // Empty target = user cleared the box via select-replace / Cmd-A +
    // Delete. Commit the cleared box and stay put. Distinct from
    // "non-digit input" below: that's `sanitize(...) === ''` while
    // `target !== ''`, which should be ignored.
    if (target === '') {
      const next = value.slice(0, idx) + value.slice(idx + 1);
      commit(next);
      return;
    }
    const raw = sanitize(target);
    if (!raw) return; // non-digit input — discard, keep box as-is
    // Single-character replace semantics. Browsers with maxLength=1
    // sometimes deliver `"oldnew"` when typing into a non-empty box
    // (Chrome) and `"new"` other times — taking the last char makes
    // both branches do the same thing: "this digit replaces this box".
    // Paste is handled separately by onPaste so multi-digit input
    // through this handler is an edge case worth normalising.
    const ch = raw[raw.length - 1];
    const next = value.slice(0, idx) + ch + value.slice(idx + 1);
    commit(next);
    const nextIdx = Math.min(idx + 1, LENGTH - 1);
    refs.current[nextIdx]?.focus();
  };

  const handleKey = (idx: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (cells[idx]) {
        // Erase current box's character; stay put.
        const next = value.slice(0, idx) + value.slice(idx + 1);
        commit(next);
      } else if (idx > 0) {
        // Empty box → erase the previous box and move focus left.
        const next = value.slice(0, idx - 1) + value.slice(idx);
        commit(next);
        refs.current[idx - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      refs.current[idx - 1]?.focus();
      e.preventDefault();
    } else if (e.key === 'ArrowRight' && idx < LENGTH - 1) {
      refs.current[idx + 1]?.focus();
      e.preventDefault();
    }
  };

  const handlePaste = (idx: number, e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = sanitize(e.clipboardData.getData('text'));
    if (!pasted) return;
    e.preventDefault();
    // A paste-of-LENGTH (or any paste that wouldn't fit from the focused
    // index without truncation) is overwhelmingly "the whole code" — fill
    // from box 0 regardless of where the user clicked. Anything shorter
    // that fits is treated as an insertion at the focused position.
    const startIdx = pasted.length + idx > LENGTH ? 0 : idx;
    const next = (
      value.slice(0, startIdx) +
      pasted +
      value.slice(startIdx + pasted.length)
    ).slice(0, LENGTH);
    commit(next);
    const nextIdx = Math.min(startIdx + pasted.length, LENGTH - 1);
    refs.current[nextIdx]?.focus();
  };

  return (
    <div
      className="flex gap-2 sm:gap-2.5"
      role="group"
      aria-label={t('auth.onboarding.otpGroupLabel')}
    >
      {cells.map((ch, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={1}
          aria-label={t('auth.onboarding.otpDigitLabel', {
            index: i + 1,
            total: LENGTH,
          })}
          value={ch}
          disabled={isDisabled}
          onChange={(e) => handleChange(i, e)}
          onKeyDown={(e) => handleKey(i, e)}
          onPaste={(e) => handlePaste(i, e)}
          className={cn(
            'h-12 w-full min-w-0 flex-1 rounded-md border bg-surface text-center font-mono text-xl tabular-nums',
            'transition-colors outline-none',
            'focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30',
            hasError ? 'border-destructive text-destructive' : 'border-border',
            isDisabled && 'cursor-not-allowed opacity-60',
            ch && !hasError && 'border-border-strong',
          )}
        />
      ))}
    </div>
  );
}
