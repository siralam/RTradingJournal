import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DecimalInput } from './decimal-input';
import { Decimal } from '../../utils/decimal';

// Harness that mirrors how DecimalInput is used in forms: controlled by the parent,
// value round-trips through a local Decimal|null state.
function Harness(props: {
  initial?: Decimal | null;
  allowNegative?: boolean;
  onEmit?: (value: Decimal | null, rawText: string) => void;
}) {
  const [value, setValue] = useState<Decimal | null>(props.initial ?? null);
  return (
    <DecimalInput
      aria-label="amount"
      value={value}
      allowNegative={props.allowNegative}
      onChange={(v, raw) => {
        setValue(v);
        props.onEmit?.(v, raw);
      }}
    />
  );
}

const getInput = () => screen.getByLabelText('amount') as HTMLInputElement;

describe('DecimalInput — initial render', () => {
  it('renders empty when value is null', () => {
    render(<Harness />);
    expect(getInput().value).toBe('');
  });

  it('renders the Decimal value as fixed-notation text', () => {
    render(<Harness initial={new Decimal('1.23')} />);
    expect(getInput().value).toBe('1.23');
  });
});

describe('DecimalInput — typing', () => {
  it('accepts plain digits and emits a Decimal', async () => {
    const user = userEvent.setup();
    const onEmit = vi.fn();
    render(<Harness onEmit={onEmit} />);
    await user.type(getInput(), '10');
    expect(getInput().value).toBe('10');
    expect(onEmit).toHaveBeenLastCalledWith(expect.any(Decimal), '10');
    expect(onEmit.mock.lastCall?.[0].toFixed()).toBe('10');
  });

  it('preserves a trailing dot in the displayed text but emits Decimal(10)', async () => {
    const user = userEvent.setup();
    const onEmit = vi.fn();
    render(<Harness onEmit={onEmit} />);
    await user.type(getInput(), '10.');
    expect(getInput().value).toBe('10.');
    expect(onEmit.mock.lastCall?.[0]?.toFixed()).toBe('10');
  });

  it('permits a lone dot as an intermediate state and emits null', async () => {
    const user = userEvent.setup();
    const onEmit = vi.fn();
    render(<Harness onEmit={onEmit} />);
    await user.type(getInput(), '.');
    expect(getInput().value).toBe('.');
    expect(onEmit).toHaveBeenLastCalledWith(null, '.');
  });

  it('rejects letters and symbols', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = getInput();
    await user.type(input, 'a');
    expect(input.value).toBe('');
    await user.type(input, '5');
    await user.type(input, '$');
    expect(input.value).toBe('5');
  });

  it('rejects a second decimal point', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(getInput(), '10.5');
    await user.type(getInput(), '.');
    expect(getInput().value).toBe('10.5');
  });
});

describe('DecimalInput — whitespace is stripped immediately on input and paste', () => {
  it('typed whitespace never appears in displayed text', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = getInput();
    await user.type(input, '1 2 3');
    expect(input.value).toBe('123');
  });

  it('pasted grouped text strips whitespace in the display (shows "1234.56")', async () => {
    const user = userEvent.setup();
    const onEmit = vi.fn();
    render(<Harness onEmit={onEmit} />);
    const input = getInput();
    await user.click(input);
    await user.paste('1 234.56');
    expect(input.value).toBe('1234.56');
    expect(onEmit.mock.lastCall?.[0]?.toFixed()).toBe('1234.56');
  });

  it('paste with comma grouping preserves commas in display but emits the parsed Decimal', async () => {
    const user = userEvent.setup();
    const onEmit = vi.fn();
    render(<Harness onEmit={onEmit} />);
    await user.click(getInput());
    await user.paste('1,234.56');
    expect(getInput().value).toBe('1,234.56');
    expect(onEmit.mock.lastCall?.[0]?.toFixed()).toBe('1234.56');
  });
});

describe('DecimalInput — sign handling', () => {
  it('rejects a leading minus when allowNegative is false (default)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(getInput(), '-5');
    expect(getInput().value).toBe('5'); // '-' rejected, '5' accepted
  });

  it('accepts a leading minus when allowNegative is true', async () => {
    const user = userEvent.setup();
    const onEmit = vi.fn();
    render(<Harness allowNegative onEmit={onEmit} />);
    await user.type(getInput(), '-5');
    expect(getInput().value).toBe('-5');
    expect(onEmit.mock.lastCall?.[0]?.toFixed()).toBe('-5');
  });

  it('rejects a minus in a non-leading position even with allowNegative', async () => {
    const user = userEvent.setup();
    render(<Harness allowNegative />);
    await user.type(getInput(), '5');
    await user.type(getInput(), '-');
    expect(getInput().value).toBe('5');
  });
});

describe('DecimalInput — blur canonicalisation', () => {
  it('rewrites grouped text to canonical fixed notation on blur', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = getInput();
    await user.click(input);
    await user.paste('1,234.50');
    await user.tab(); // blur
    expect(input.value).toBe('1234.5');
  });

  it('leaves lone "-" or "." unchanged on blur', async () => {
    const user = userEvent.setup();
    render(<Harness allowNegative />);
    const input = getInput();
    await user.type(input, '-');
    await user.tab();
    expect(input.value).toBe('-');
  });

  it('clears to empty when only commas were entered', async () => {
    const user = userEvent.setup();
    const onEmit = vi.fn();
    render(<Harness onEmit={onEmit} />);
    const input = getInput();
    await user.click(input);
    await user.paste(',,,');
    expect(input.value).toBe(',,,');
    await user.tab();
    expect(input.value).toBe('');
    expect(onEmit).toHaveBeenLastCalledWith(null, '');
  });

  it('forwards a custom onBlur prop', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(
      <DecimalInput
        aria-label="amount"
        value={null}
        onChange={() => {}}
        onBlur={onBlur}
      />,
    );
    await user.click(getInput());
    await user.tab();
    expect(onBlur).toHaveBeenCalledTimes(1);
  });
});

describe('DecimalInput — parent-driven value changes', () => {
  it('parent echoing back the same Decimal does not clobber in-progress text like "10."', async () => {
    // Harness re-sends a new Decimal on every change — this simulates a form that
    // controls value via its own state and passes it back each render.
    const user = userEvent.setup();
    render(<Harness />);
    const input = getInput();
    await user.type(input, '10.');
    // After '10.' the parent state becomes Decimal(10) and re-renders.
    // The effect must NOT overwrite '10.' with '10' because it matches the last emission.
    expect(input.value).toBe('10.');
  });

  it('external reset to null clears the displayed text', () => {
    function ExternalReset() {
      const [value, setValue] = useState<Decimal | null>(new Decimal('5'));
      return (
        <>
          <DecimalInput
            aria-label="amount"
            value={value}
            onChange={(v) => setValue(v)}
          />
          <button onClick={() => setValue(null)}>reset</button>
        </>
      );
    }
    render(<ExternalReset />);
    expect(getInput().value).toBe('5');
    act(() => {
      screen.getByText('reset').click();
    });
    expect(getInput().value).toBe('');
  });
});
