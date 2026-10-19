import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../i18n';
import { TimePicker } from './time-picker';

// Harness mirroring form usage: the parent holds the last committed time and
// a picker-invalid flag, exactly like the dialogs' isFormValid gates.
function Harness(props: {
  initial?: string;
  onInvalidChange?: (invalid: boolean) => void;
}) {
  const [value, setValue] = useState(props.initial ?? '14:30');
  return (
    <I18nextProvider i18n={i18n}>
      <TimePicker
        value={value}
        onChange={setValue}
        onInvalidChange={props.onInvalidChange}
      />
      <output data-testid="committed">{value}</output>
    </I18nextProvider>
  );
}

const getInput = () => screen.getByPlaceholderText('HH:MM') as HTMLInputElement;

describe('TimePicker invalid-state propagation', () => {
  it('reports valid on mount when seeded with a valid time', () => {
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);
    expect(onInvalidChange).toHaveBeenLastCalledWith(false);
  });

  it('reports invalid per keystroke while the text does not parse, before any blur', async () => {
    const user = userEvent.setup();
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);

    await user.clear(getInput());
    await user.type(getInput(), '25:99');

    // Flag went up during typing — a direct Submit click cannot race the
    // blur-side error display.
    expect(onInvalidChange).toHaveBeenLastCalledWith(true);
    // The stale last-good value is still what the parent holds.
    expect(screen.getByTestId('committed')).toHaveTextContent('14:30');
  });

  it('reports valid again and commits when the text becomes a valid time', async () => {
    const user = userEvent.setup();
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);

    await user.clear(getInput());
    await user.type(getInput(), '09:15');

    expect(onInvalidChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('committed')).toHaveTextContent('09:15');
  });

  it('reverts an emptied input to the last committed time on blur', async () => {
    const user = userEvent.setup();
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);

    await user.clear(getInput());
    expect(onInvalidChange).toHaveBeenLastCalledWith(true);

    // Close the focus-opened popover, then blur; applyTime runs on a 150 ms
    // timeout (real timers — fake timers deadlock Radix's popover in jsdom).
    await user.keyboard('{Escape}');
    await user.tab();

    await waitFor(() => expect(getInput().value).toBe('14:30'));
    // The flag drop rides a passive effect that can flush a tick after the
    // DOM revert above — wait for it too, or this assertion is flaky.
    await waitFor(() =>
      expect(onInvalidChange).toHaveBeenLastCalledWith(false),
    );
  });

  it('keeps the error state (and the invalid flag) after blurring unparseable text', async () => {
    const user = userEvent.setup();
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);

    await user.clear(getInput());
    await user.type(getInput(), '99:99');
    await user.keyboard('{Escape}');
    await user.tab();

    // The blur-side error appears once the 150 ms applyTime timeout fires.
    await waitFor(() =>
      expect(screen.getByText(/valid time|時間/)).toBeInTheDocument(),
    );
    expect(getInput().value).toBe('99:99');
    expect(onInvalidChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId('committed')).toHaveTextContent('14:30');
  });
});
