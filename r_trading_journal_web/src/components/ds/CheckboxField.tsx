import type { CheckedState } from '@radix-ui/react-checkbox';
import { Checkbox } from '../ds-primitives/checkbox';
import { cn } from '../ds-primitives/utils';

export interface CheckboxFieldProps {
  /** Must be unique within the page — links the `<label>` to the `<Checkbox>`. */
  id: string;
  checked: boolean | 'indeterminate';
  onCheckedChange: (checked: CheckedState) => void;
  /** Short label shown in medium weight next to the checkbox. */
  title: string;
  /** Optional longer description rendered below the title in muted text. */
  description?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * A reusable checkbox row with an optional description line below the label.
 *
 * ```tsx
 * <CheckboxField
 *   id="migrate-tz"
 *   checked={migrate}
 *   onCheckedChange={(v) => setMigrate(v === true)}
 *   title="Update recurring schedules"
 *   description="Re-anchors cashflows to fire at the same wall-clock time."
 * />
 * ```
 */
export function CheckboxField({
  id,
  checked,
  onCheckedChange,
  title,
  description,
  disabled,
  className,
}: CheckboxFieldProps) {
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0">
        <label
          htmlFor={id}
          className="block text-[13px] font-medium text-fg cursor-pointer select-none"
        >
          {title}
        </label>
        {description && (
          <p className="mt-0.5 text-xs text-fg-muted leading-[1.5]">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}
