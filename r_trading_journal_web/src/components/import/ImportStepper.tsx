import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { cn } from '../ds-primitives/utils';

interface ImportStepperProps {
  /** Zero-based index of the active step (0 = Upload, 1 = Preview, 2 = Import). */
  current: number;
}

/**
 * Upload → Preview → Import progress header for the CSV wizard. Route-agnostic
 * (the AI route reuses it). See the design "Import Data" stepper.
 */
export function ImportStepper({ current }: ImportStepperProps) {
  const { t } = useTranslation();
  const steps = [
    t('import.steps.upload'),
    t('import.steps.preview'),
    t('import.steps.import'),
  ];

  return (
    <div className="flex items-center mb-5">
      {steps.map((label, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <div key={label} className="flex items-center">
            {i > 0 && <div className="w-9 h-px bg-border-strong mx-3" />}
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'inline-flex items-center justify-center w-6 h-6 rounded-full border text-[11.5px] font-bold transition-colors',
                  active &&
                    'bg-primary-fill text-primary-fg border-primary-fill',
                  done && 'bg-success-soft text-success border-transparent',
                  !active &&
                    !done &&
                    'bg-surface-sunken text-fg-muted border-border',
                )}
              >
                {done ? <Check className="w-3.5 h-3.5" /> : i + 1}
              </span>
              <span
                className={cn(
                  'text-[12.5px] font-semibold',
                  active && 'text-fg',
                  done && 'text-fg-subtle',
                  !active && !done && 'text-fg-muted',
                )}
              >
                {label}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
