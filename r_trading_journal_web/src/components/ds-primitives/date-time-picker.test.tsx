import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { format } from 'date-fns';
import i18n from '../../i18n';
import { DateTimePicker } from './date-time-picker';

// Harness mirroring form usage: the parent holds the last committed date and
// a picker-invalid flag, exactly like the dialogs' isFormValid gates.
function Harness(props: { onInvalidChange?: (invalid: boolean) => void }) {
  const [value, setValue] = useState<Date | null>(
    new Date(2026, 6, 19), // local 2026-07-19
  );
  return (
    <I18nextProvider i18n={i18n}>
      <DateTimePicker
        value={value}
        onChange={setValue}
        onInvalidChange={props.onInvalidChange}
      />
      <output data-testid="committed">
        {value ? format(value, 'yyyy-MM-dd') : 'null'}
      </output>
    </I18nextProvider>
  );
}

const getInput = () =>
  screen.getByPlaceholderText('YYYY-MM-DD') as HTMLInputElement;

describe('DateTimePicker invalid-state propagation', () => {
  it('reports valid on mount when seeded with a valid date', () => {
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);
    expect(onInvalidChange).toHaveBeenLastCalledWith(false);
  });

  it('reports invalid while typed text does not parse as a real date', async () => {
    const user = userEvent.setup();
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);

    await user.clear(getInput());
    await user.type(getInput(), '2026-99-99');

    expect(onInvalidChange).toHaveBeenLastCalledWith(true);
    // Parent still holds the stale last-good date.
    expect(screen.getByTestId('committed')).toHaveTextContent('2026-07-19');
  });

  it('reports valid again and commits when a real date is typed', async () => {
    const user = userEvent.setup();
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);

    await user.clear(getInput());
    await user.type(getInput(), '2026-01-02');

    expect(onInvalidChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('committed')).toHaveTextContent('2026-01-02');
  });

  it('gates an emptied field until the clear commits on blur', async () => {
    const user = userEvent.setup();
    const onInvalidChange = vi.fn();
    render(<Harness onInvalidChange={onInvalidChange} />);

    await user.clear(getInput());

    // The onChange(null) clear only fires from the delayed blur handler, so a
    // direct Submit click could still see the stale date — the flag must be
    // up for that whole window.
    expect(onInvalidChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId('committed')).toHaveTextContent('2026-07-19');

    // Close the focus-opened popover, then blur (the blur handler skips its
    // commit while the popover is open); the 150 ms timeout commits null.
    await user.keyboard('{Escape}');
    await user.tab();
    await waitFor(() =>
      expect(screen.getByTestId('committed')).toHaveTextContent('null'),
    );

    // Empty now IS the committed state — the parent's own required-date
    // check gates from here, not the invalid flag. The flag drop rides a
    // passive effect that can flush a tick after the commit — wait for it.
    await waitFor(() =>
      expect(onInvalidChange).toHaveBeenLastCalledWith(false),
    );
  });
});
