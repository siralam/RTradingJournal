import type { ReactNode } from 'react';
import { Label } from '../ds-primitives/label';

interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  /** Optional element rendered on the right of the label row (e.g. a "Verified" pill). */
  action?: ReactNode;
  children: ReactNode;
}

export function Field({ label, htmlFor, hint, action, children }: FieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={htmlFor} className="text-[13px] font-medium text-fg">
          {label}
        </Label>
        {action}
      </div>
      {children}
      {hint && (
        <div className="text-xs text-fg-muted leading-[1.5]">{hint}</div>
      )}
    </div>
  );
}

interface FieldDividerProps {
  className?: string;
}

export function FieldDivider({ className }: FieldDividerProps) {
  return <div className={`my-4 h-px bg-border ${className ?? ''}`} />;
}
