import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { PasswordStrength } from '../../../utils/password-policy';
import { cn } from '../../ds-primitives/utils';

interface ObStrengthMeterProps {
  strength: PasswordStrength;
}

/**
 * 4-segment strength bar + label + 4-item checklist. Consumes the
 * `PasswordStrength` shape from `password-policy.ts` — that module owns
 * the regex parity with the backend; this component is purely
 * presentational.
 *
 * Bar segments fill 1..4 based on `strength.score`. Each lit segment uses
 * the same colour for the run rather than gradient — matches the design.
 */
export function ObStrengthMeter({ strength }: ObStrengthMeterProps) {
  const { t } = useTranslation();
  const { score, label, checks } = strength;

  // Colour the lit segments by score. The semantic token set exposes
  // `success`, `warning`, `destructive`; score 3 ("good") and score 4
  // ("strong") differ by opacity so a fully-strong password reads as a
  // visibly bolder bar than a 3-of-4 one without breaking the
  // semantic-tokens-only rule. Score 0 is unreachable in the rendered
  // segments (the `score >= n` guard below skips all four) but we name
  // it explicitly so a future refactor of the guard can't silently
  // paint segments red.
  const colorClass =
    score === 0
      ? 'bg-surface-sunken'
      : score === 1
        ? 'bg-destructive'
        : score === 2
          ? 'bg-warning'
          : score === 3
            ? 'bg-success/70'
            : 'bg-success';

  const items: { key: keyof typeof checks; labelKey: string }[] = [
    { key: 'len', labelKey: 'auth.onboarding.passwordRule.length' },
    { key: 'letter', labelKey: 'auth.onboarding.passwordRule.letter' },
    { key: 'digit', labelKey: 'auth.onboarding.passwordRule.digit' },
    { key: 'special', labelKey: 'auth.onboarding.passwordRule.special' },
  ];

  return (
    <div className="mt-2.5 space-y-2">
      <div className="flex gap-1.5">
        {[1, 2, 3, 4].map((n) => (
          <span
            key={n}
            className={cn(
              'h-1.5 flex-1 rounded-full transition-colors',
              score >= n ? colorClass : 'bg-surface-sunken',
            )}
            aria-hidden="true"
          />
        ))}
      </div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-fg-muted">
          {t('auth.onboarding.passwordStrength')}
        </span>
        <span
          className={cn(
            'font-semibold',
            score >= 3
              ? 'text-success'
              : score === 2
                ? 'text-warning'
                : score === 1
                  ? 'text-destructive'
                  : 'text-fg-muted',
          )}
        >
          {label ? t(`auth.onboarding.passwordStrengthLabel.${label}`) : ''}
        </span>
      </div>
      <ul className="space-y-1 text-xs">
        {items.map(({ key, labelKey }) => {
          const met = checks[key];
          return (
            <li
              key={key}
              className={cn(
                'flex items-center gap-1.5',
                met ? 'text-fg' : 'text-fg-muted',
              )}
            >
              <span
                className={cn(
                  'inline-flex h-3.5 w-3.5 items-center justify-center rounded-full',
                  met
                    ? 'bg-success-fill text-success-fg'
                    : 'bg-surface-sunken text-fg-muted',
                )}
                aria-hidden="true"
              >
                {met ? (
                  <Check size={10} strokeWidth={3} />
                ) : (
                  <span className="h-1 w-1 rounded-full bg-current" />
                )}
              </span>
              <span>{t(labelKey)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
