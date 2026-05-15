import * as React from 'react';
import { Input } from './input';
import { Decimal, parseDecimal } from '../../utils/decimal';

export interface DecimalInputProps extends Omit<
  React.ComponentProps<'input'>,
  'value' | 'onChange' | 'type' | 'inputMode'
> {
  value: Decimal | null;
  onChange: (value: Decimal | null, rawText: string) => void;
  allowNegative?: boolean;
}

// Characters users can type: digits, dot (decimal), comma (grouping — stripped immediately),
// and optionally a leading minus. Whitespace is stripped immediately on entry so it never
// shows in the displayed text.
const POSITIVE_INPUT_PATTERN = /^[\d.,]*$/;
const SIGNED_INPUT_PATTERN = /^-?[\d.,]*$/;
// After stripping grouping, the remaining numeric string must match this.
const POSITIVE_NUMERIC_PATTERN = /^\d*\.?\d*$/;
const SIGNED_NUMERIC_PATTERN = /^-?\d*\.?\d*$/;

function stripGrouping(s: string): string {
  return s.replace(/,/g, '');
}

function stripWhitespace(s: string): string {
  return s.replace(/\s/g, '');
}

function DecimalInput({
  value,
  onChange,
  allowNegative = false,
  onBlur,
  ...props
}: DecimalInputProps) {
  const inputPattern = allowNegative
    ? SIGNED_INPUT_PATTERN
    : POSITIVE_INPUT_PATTERN;
  const numericPattern = allowNegative
    ? SIGNED_NUMERIC_PATTERN
    : POSITIVE_NUMERIC_PATTERN;
  const [text, setText] = React.useState<string>(value ? value.toFixed() : '');
  const lastEmittedRef = React.useRef<string>(value ? value.toFixed() : '');

  React.useEffect(() => {
    const incoming = value ? value.toFixed() : '';
    if (incoming !== lastEmittedRef.current) {
      setText(incoming);
      lastEmittedRef.current = incoming;
    }
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Strip whitespace immediately so it never appears in the displayed text.
    const next = stripWhitespace(e.target.value);
    // Reject any character outside the allowed input set — prevents letters, symbols,
    // multiple minus signs, etc. Intermediate typing states (empty, lone '-' or '.') pass.
    if (!inputPattern.test(next)) return;

    const stripped = stripGrouping(next);
    // After stripping grouping, ensure we still have a shape that could become a
    // valid number (or an intermediate state like "", "-", ".").
    if (
      stripped !== '' &&
      stripped !== '-' &&
      stripped !== '.' &&
      !numericPattern.test(stripped)
    )
      return;

    setText(next);
    const parsed = parseDecimal(stripped);
    lastEmittedRef.current = parsed ? parsed.toFixed() : '';
    onChange(parsed, next);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const stripped = stripGrouping(text);
    if (stripped && stripped !== '-' && stripped !== '.') {
      const parsed = parseDecimal(stripped);
      if (parsed) {
        const canonical = parsed.toFixed();
        setText(canonical);
        lastEmittedRef.current = canonical;
      }
    } else if (stripped === '' && text !== '') {
      // User had only commas — treat as cleared.
      setText('');
      lastEmittedRef.current = '';
      onChange(null, '');
    }
    onBlur?.(e);
  };

  return (
    <Input
      {...props}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onChange={handleChange}
      onBlur={handleBlur}
    />
  );
}

export { DecimalInput };
