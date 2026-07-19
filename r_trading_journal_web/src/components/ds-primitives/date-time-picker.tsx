'use client';

import * as React from 'react';
import { CalendarIcon } from 'lucide-react';
import { format, parse, isValid } from 'date-fns';
import { useTranslation } from 'react-i18next';

import { cn } from './utils';
import { Calendar } from './calendar';
import { Popover, PopoverContent, PopoverAnchor } from './popover';
import { Input } from './input';

interface DateTimePickerProps {
  value: Date | null;
  onChange: (date: Date | null) => void;
  /** Fires whenever the displayed text starts/stops matching the committed
   *  `value`. While true, what the user sees differs from what the parent
   *  holds — forms must treat themselves as invalid or they will submit
   *  stale data behind the (rejected or not-yet-committed) input. Covers
   *  unparseable text AND an emptied field whose onChange(null) clear only
   *  commits on the delayed blur handler. */
  onInvalidChange?: (invalid: boolean) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** When true the calendar pops open immediately on mount. */
  autoOpen?: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parsesAsDate(val: string): boolean {
  return DATE_RE.test(val) && isValid(parse(val, 'yyyy-MM-dd', new Date()));
}

function DateTimePicker({
  value,
  onChange,
  onInvalidChange,
  placeholder = 'YYYY-MM-DD',
  disabled = false,
  className,
  autoOpen = false,
}: DateTimePickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [inputValue, setInputValue] = React.useState(
    value ? format(value, 'yyyy-MM-dd') : '',
  );
  const [error, setError] = React.useState<string | null>(null);

  const inputRef = React.useRef<HTMLInputElement>(null);
  const inputValueRef = React.useRef(inputValue);
  const openRef = React.useRef(open);
  const blurTimeoutRef = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const skipNextFocusRef = React.useRef(false);

  openRef.current = open;
  inputValueRef.current = inputValue;

  React.useEffect(() => {
    setInputValue(value ? format(value, 'yyyy-MM-dd') : '');
    setError(null);
  }, [value]);

  // Parseable text has already been committed via onChange, so unparseable
  // text is "display ≠ data". Empty text is "display ≠ data" too until its
  // onChange(null) fires from the delayed blur handler — a Submit click can
  // land inside that window, so an emptied field must gate while `value`
  // still holds the old date. Once the clear commits, empty === null and the
  // flag drops (the parent's own required-date check takes over).
  const inputInvalid =
    inputValue.trim() === '' ? value !== null : !parsesAsDate(inputValue);
  React.useEffect(() => {
    onInvalidChange?.(inputInvalid);
  }, [inputInvalid, onInvalidChange]);

  React.useEffect(() => {
    return () => {
      if (blurTimeoutRef.current) clearTimeout(blurTimeoutRef.current);
    };
  }, []);

  const validateAndApply = (val: string) => {
    if (!val.trim()) {
      onChange(null);
      setError(null);
      return;
    }
    if (parsesAsDate(val)) {
      onChange(parse(val, 'yyyy-MM-dd', new Date()));
      setError(null);
    } else {
      setError(t('validation.invalidDateFormat'));
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setInputValue(val);
    if (error) setError(null);
    if (DATE_RE.test(val)) {
      validateAndApply(val);
    }
  };

  const handleBlur = () => {
    blurTimeoutRef.current = setTimeout(() => {
      if (!openRef.current) {
        validateAndApply(inputValueRef.current);
      }
    }, 150);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      validateAndApply(inputValue);
      setOpen(false);
    }
  };

  const handleDateSelect = (day: Date | undefined) => {
    if (!day) return;
    if (blurTimeoutRef.current) clearTimeout(blurTimeoutRef.current);
    const formatted = format(day, 'yyyy-MM-dd');
    setInputValue(formatted);
    onChange(day);
    setError(null);
    setOpen(false);
    skipNextFocusRef.current = true;
    inputRef.current?.focus();
  };

  return (
    <div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div className="relative">
            <Input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={handleInputChange}
              onBlur={handleBlur}
              onKeyDown={handleKeyDown}
              autoFocus={autoOpen}
              onFocus={() => {
                if (skipNextFocusRef.current) {
                  skipNextFocusRef.current = false;
                  return;
                }
                setOpen(true);
              }}
              placeholder={placeholder}
              disabled={disabled}
              className={cn(
                'h-9 pr-9',
                error &&
                  'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/50',
                className,
              )}
            />
            <CalendarIcon className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-muted" />
          </div>
        </PopoverAnchor>
        <PopoverContent
          className="w-auto p-0"
          align="start"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (inputRef.current?.contains(e.target as Node)) {
              e.preventDefault();
            }
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <Calendar
            mode="single"
            selected={value ?? undefined}
            onSelect={handleDateSelect}
          />
          <div className="border-border border-t p-2">
            <button
              type="button"
              onClick={() => handleDateSelect(new Date())}
              className="hover:bg-surface-sunken w-full rounded-md py-1.5 text-sm font-medium text-fg transition-colors"
            >
              {t('common.today')}
            </button>
          </div>
        </PopoverContent>
      </Popover>
      {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
    </div>
  );
}

export { DateTimePicker };
export type { DateTimePickerProps };
