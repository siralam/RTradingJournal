import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ObOtpInput } from './ObOtpInput';

// Identity i18n so aria-label assertions can target the raw key + interpolated args.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}|${JSON.stringify(opts)}` : key,
  }),
}));

function Harness(props: {
  initial?: string;
  onComplete?: (v: string) => void;
  locked?: boolean;
  hasError?: boolean;
}) {
  const [value, setValue] = useState(props.initial ?? '');
  return (
    <ObOtpInput
      value={value}
      onChange={setValue}
      onComplete={props.onComplete}
      locked={props.locked}
      hasError={props.hasError}
    />
  );
}

const boxes = () =>
  screen
    .getAllByRole('textbox')
    .filter((el) =>
      el
        .getAttribute('aria-label')
        ?.startsWith('auth.onboarding.otpDigitLabel'),
    ) as HTMLInputElement[];

describe('ObOtpInput — typing', () => {
  it('fills each box left-to-right and advances focus', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const inputs = boxes();
    expect(inputs).toHaveLength(6);
    inputs[0].focus();
    await user.keyboard('1');
    expect(inputs[0].value).toBe('1');
    expect(document.activeElement).toBe(inputs[1]);
    await user.keyboard('2');
    await user.keyboard('3');
    expect(inputs[1].value).toBe('2');
    expect(inputs[2].value).toBe('3');
    expect(document.activeElement).toBe(inputs[3]);
  });

  it('ignores non-digit input', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const inputs = boxes();
    inputs[0].focus();
    await user.keyboard('abc');
    expect(inputs[0].value).toBe('');
  });

  it('clears the box when select-replace fires onChange with empty value', () => {
    // Cmd-A + Delete inside a filled box delivers `e.target.value = ''`.
    // The handler must treat this as "user cleared this box" rather
    // than silently ignoring it.
    render(<Harness initial="12" />);
    const inputs = boxes();
    fireEvent.change(inputs[0], { target: { value: '' } });
    expect(inputs[0].value).toBe('2');
    expect(inputs[1].value).toBe('');
  });

  it('normalises Chrome-style append (target.value="19") to last-char replace', () => {
    // Chrome with maxLength=1 sometimes delivers the appended value
    // `"oldnew"` via onChange. Our handler must treat that as
    // "replace this box with the new digit, keep forward boxes intact".
    render(<Harness initial="12" />);
    const inputs = boxes();
    fireEvent.change(inputs[0], { target: { value: '19' } });
    expect(inputs[0].value).toBe('9');
    expect(inputs[1].value).toBe('2');
  });
});

describe('ObOtpInput — backspace cascade', () => {
  it('erases the current box if it has a value (no focus shift)', async () => {
    const user = userEvent.setup();
    render(<Harness initial="123" />);
    const inputs = boxes();
    inputs[2].focus();
    await user.keyboard('{Backspace}');
    expect(inputs[2].value).toBe('');
    expect(inputs[0].value).toBe('1');
    expect(inputs[1].value).toBe('2');
  });

  it('erases previous box + moves focus left when current is empty', async () => {
    const user = userEvent.setup();
    render(<Harness initial="12" />);
    const inputs = boxes();
    inputs[2].focus();
    await user.keyboard('{Backspace}');
    expect(inputs[1].value).toBe('');
    expect(document.activeElement).toBe(inputs[1]);
  });
});

describe('ObOtpInput — arrow keys', () => {
  it('ArrowLeft moves focus left', async () => {
    const user = userEvent.setup();
    render(<Harness initial="123" />);
    const inputs = boxes();
    inputs[2].focus();
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(inputs[1]);
  });

  it('ArrowRight moves focus right', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const inputs = boxes();
    inputs[0].focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(inputs[1]);
  });
});

describe('ObOtpInput — paste', () => {
  it('distributes a 6-digit paste across all boxes from focused index', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const inputs = boxes();
    inputs[0].focus();
    await user.paste('123456');
    expect(inputs.map((i) => i.value)).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('strips non-digits from the pasted text', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const inputs = boxes();
    inputs[0].focus();
    await user.paste('12-34-56');
    expect(inputs.map((i) => i.value)).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('fills from box 0 when a full code is pasted into a non-first box', async () => {
    // User clicked into box 4 then pasted the 6-digit OTP. The whole
    // code should fill from box 0 instead of dropping the last 4 digits.
    const user = userEvent.setup();
    render(<Harness />);
    const inputs = boxes();
    inputs[4].focus();
    await user.paste('123456');
    expect(inputs.map((i) => i.value)).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('respects the focused index for partial paste that fits', async () => {
    const user = userEvent.setup();
    render(<Harness initial="12" />);
    const inputs = boxes();
    inputs[2].focus();
    await user.paste('34');
    expect(inputs.map((i) => i.value)).toEqual(['1', '2', '3', '4', '', '']);
  });
});

describe('ObOtpInput — onComplete dedupe', () => {
  it('fires onComplete exactly once when the 6th digit lands', async () => {
    const onComplete = vi.fn();
    const user = userEvent.setup();
    render(<Harness onComplete={onComplete} />);
    const inputs = boxes();
    inputs[0].focus();
    await user.paste('123456');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenLastCalledWith('123456');
  });

  it('does NOT re-fire when a 6-char value is mutated in place', async () => {
    const onComplete = vi.fn();
    const user = userEvent.setup();
    render(<Harness initial="123456" onComplete={onComplete} />);
    const inputs = boxes();
    // Mounting with a pre-full value should not auto-fire.
    expect(onComplete).not.toHaveBeenCalled();
    inputs[5].focus();
    // Replace digit in box 5 — value remains 6 chars, must NOT re-fire.
    await user.keyboard('9');
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('re-fires after the user backspaces and re-types the 6th digit', async () => {
    const onComplete = vi.fn();
    const user = userEvent.setup();
    render(<Harness onComplete={onComplete} />);
    const inputs = boxes();
    inputs[0].focus();
    await user.paste('123456');
    expect(onComplete).toHaveBeenCalledTimes(1);
    inputs[5].focus();
    await user.keyboard('{Backspace}'); // value: '12345'
    await user.keyboard('7'); // value: '123457' → transition, fire again
    expect(onComplete).toHaveBeenCalledTimes(2);
    expect(onComplete).toHaveBeenLastCalledWith('123457');
  });
});

describe('ObOtpInput — locked state', () => {
  it('disables every input when locked is true', () => {
    render(<Harness locked />);
    boxes().forEach((b) => expect(b).toBeDisabled());
  });

  it('refocuses the first box when locked transitions false (empty value)', async () => {
    function Toggler() {
      const [locked, setLocked] = useState(true);
      const [value, setValue] = useState('');
      return (
        <>
          <ObOtpInput value={value} onChange={setValue} locked={locked} />
          <button type="button" onClick={() => setLocked(false)}>
            unlock
          </button>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Toggler />);
    await user.click(screen.getByText('unlock'));
    const inputs = boxes();
    expect(document.activeElement).toBe(inputs[0]);
  });

  it('refocuses on unlock even when value is partially filled', async () => {
    // The parent may keep a partially-typed value after a lock; on
    // unlock the user expects focus to land back inside the input so
    // they can finish typing without clicking.
    function Toggler() {
      const [locked, setLocked] = useState(true);
      const [value, setValue] = useState('123');
      return (
        <>
          <ObOtpInput value={value} onChange={setValue} locked={locked} />
          <button type="button" onClick={() => setLocked(false)}>
            unlock
          </button>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Toggler />);
    await user.click(screen.getByText('unlock'));
    const inputs = boxes();
    // Focus lands on box 3 (value.length = 3 → first empty box).
    expect(document.activeElement).toBe(inputs[3]);
  });
});
