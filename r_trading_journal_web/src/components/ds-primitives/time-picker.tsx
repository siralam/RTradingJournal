'use client';

import * as React from 'react';
import { ClockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from './utils';
import { Input } from './input';
import { Popover, PopoverAnchor, PopoverContent } from './popover';

interface TimePickerProps {
  value: string;
  onChange: (time: string) => void;
  /** Fires whenever the displayed text starts/stops being a committed valid
   *  time. While true, the parent's last-good `value` differs from what the
   *  user sees — forms must treat themselves as invalid or they will submit
   *  stale data behind the visible (rejected) input. Reported per keystroke,
   *  not on blur, so a direct click on Submit can never race the flag. */
  onInvalidChange?: (invalid: boolean) => void;
  disabled?: boolean;
  className?: string;
  /** Pass the DialogContent DOM node when used inside a Radix Dialog so the
   *  popover portals into the dialog subtree, escaping react-remove-scroll's
   *  global wheel/touch lock. */
  portalContainer?: HTMLElement | null;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const HOURS = Array.from({ length: 24 }, (_, i) =>
  i.toString().padStart(2, '0'),
);
const MINUTES = [
  '00',
  '05',
  '10',
  '15',
  '20',
  '25',
  '30',
  '35',
  '40',
  '45',
  '50',
  '55',
];

function TimePicker({
  value,
  onChange,
  onInvalidChange,
  disabled,
  className,
  portalContainer,
}: TimePickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [inputValue, setInputValue] = React.useState(value);
  const [error, setError] = React.useState<string | null>(null);

  const inputRef = React.useRef<HTMLInputElement>(null);
  const hourColRef = React.useRef<HTMLDivElement>(null);
  const minuteColRef = React.useRef<HTMLDivElement>(null);
  const inputValueRef = React.useRef(inputValue);
  const valueRef = React.useRef(value);
  const openRef = React.useRef(open);
  const blurTimeoutRef = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const skipNextFocusRef = React.useRef(false);

  openRef.current = open;
  inputValueRef.current = inputValue;

  const selectedHour = TIME_RE.test(value) ? value.slice(0, 2) : null;
  const selectedMinute = TIME_RE.test(value) ? value.slice(3, 5) : null;

  React.useEffect(() => {
    valueRef.current = value;
    setInputValue(value);
    setError(null);
  }, [value]);

  // Any parseable text has already been committed via onChange, so "doesn't
  // parse" is exactly "display ≠ data".
  const inputInvalid = !TIME_RE.test(inputValue);
  React.useEffect(() => {
    onInvalidChange?.(inputInvalid);
  }, [inputInvalid, onInvalidChange]);

  React.useEffect(() => {
    return () => {
      if (blurTimeoutRef.current) clearTimeout(blurTimeoutRef.current);
    };
  }, []);

  // Scroll selected items into view when popover opens
  React.useEffect(() => {
    if (!open) return;
    const scrollSelected = (col: HTMLDivElement | null) => {
      const selected = col?.querySelector('[data-selected="true"]');
      selected?.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    requestAnimationFrame(() => {
      scrollSelected(hourColRef.current);
      scrollSelected(minuteColRef.current);
    });
  }, [open]);

  const applyTime = (val: string) => {
    if (TIME_RE.test(val)) {
      onChange(val);
      setError(null);
    } else if (val.trim()) {
      setError(t('validation.invalidTimeFormat'));
    } else {
      // Emptied then left: an empty required time has no meaning, so restore
      // the last committed value — display and data agree again.
      setInputValue(valueRef.current);
      setError(null);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setInputValue(val);
    if (error) setError(null);
    if (TIME_RE.test(val)) {
      onChange(val);
      setError(null);
    }
  };

  const handleBlur = () => {
    blurTimeoutRef.current = setTimeout(() => {
      if (!openRef.current) applyTime(inputValueRef.current);
    }, 150);
  };

  const handleHourSelect = (h: string) => {
    const m = selectedMinute ?? '00';
    const newTime = `${h}:${m}`;
    setInputValue(newTime);
    onChange(newTime);
    setError(null);
  };

  const handleMinuteSelect = (m: string) => {
    const h = selectedHour ?? '00';
    const newTime = `${h}:${m}`;
    setInputValue(newTime);
    onChange(newTime);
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
              onFocus={() => {
                if (skipNextFocusRef.current) {
                  skipNextFocusRef.current = false;
                  return;
                }
                setOpen(true);
              }}
              placeholder="HH:MM"
              disabled={disabled}
              maxLength={5}
              className={cn(
                'h-9 pr-9',
                error &&
                  'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/50',
                className,
              )}
            />
            <button
              type="button"
              tabIndex={-1}
              disabled={disabled}
              onClick={() => setOpen((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg transition-colors"
            >
              <ClockIcon className="size-4" />
            </button>
          </div>
        </PopoverAnchor>
        <PopoverContent
          container={portalContainer}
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
          <div className="flex divide-x divide-border h-52 overflow-hidden">
            {/* Hours */}
            <div
              ref={hourColRef}
              className="flex flex-col overflow-y-auto min-h-0 py-1 w-16"
            >
              {HOURS.map((h) => (
                <button
                  key={h}
                  type="button"
                  data-selected={h === selectedHour}
                  onClick={() => handleHourSelect(h)}
                  className={cn(
                    'mx-1 flex shrink-0 items-center justify-center rounded-md h-8 text-sm font-medium transition-colors',
                    h === selectedHour
                      ? 'bg-primary-fill text-primary-fg'
                      : 'hover:bg-surface-sunken hover:text-fg text-fg',
                  )}
                >
                  {h}
                </button>
              ))}
            </div>
            {/* Minutes */}
            <div
              ref={minuteColRef}
              className="flex flex-col overflow-y-auto min-h-0 py-1 w-16"
            >
              {MINUTES.map((m) => (
                <button
                  key={m}
                  type="button"
                  data-selected={m === selectedMinute}
                  onClick={() => handleMinuteSelect(m)}
                  className={cn(
                    'mx-1 flex shrink-0 items-center justify-center rounded-md h-8 text-sm font-medium transition-colors',
                    m === selectedMinute
                      ? 'bg-primary-fill text-primary-fg'
                      : 'hover:bg-surface-sunken hover:text-fg text-fg',
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </PopoverContent>
      </Popover>
      {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
    </div>
  );
}

export { TimePicker };
export type { TimePickerProps };
