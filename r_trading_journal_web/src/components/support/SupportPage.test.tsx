import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'en' },
  }),
}));

const mutate = vi.fn();
const state = {
  isPending: false,
  isError: false,
  error: undefined as unknown,
  // `undefined` models "settings have not loaded yet" — a third state, not a
  // synonym for "unavailable".
  attachmentsEnabled: undefined as boolean | undefined,
  settingsError: false,
};

vi.mock('../../hooks', () => ({
  useUserSettings: () => ({
    data:
      state.attachmentsEnabled === undefined
        ? undefined
        : { attachmentsEnabled: state.attachmentsEnabled },
    isError: state.settingsError,
  }),
  useCreateSupportRequest: () => ({
    mutate,
    reset: vi.fn(),
    isPending: state.isPending,
    isError: state.isError,
    error: state.error,
  }),
}));

vi.mock('../../utils/appVersion', () => ({
  getAppVersion: () => ({ label: 'v1.0.202609010000', buildYear: 2026 }),
}));

// Radix Select renders through a portal and depends on pointer APIs jsdom
// does not implement, so it cannot be driven in a test. Swapping it for a
// native <select> keeps the component's own logic — which is what these tests
// are about — reachable.
vi.mock('../ds-primitives/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value?: string;
    onValueChange: (v: string) => void;
    children: React.ReactNode;
  }) => (
    <select
      aria-label="support.categoryLabel"
      value={value ?? ''}
      onChange={(e) => onValueChange(e.target.value)}
    >
      <option value="" />
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  SelectItem: ({
    value,
    children,
  }: {
    value: string;
    children: React.ReactNode;
  }) => <option value={value}>{children}</option>,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

import { SupportPage } from './SupportPage';

function chooseCategory(value = 'BUG') {
  fireEvent.change(screen.getByLabelText('support.categoryLabel'), {
    target: { value },
  });
}

/** Completes and submits the form, resolving with the given outcome. */
function submitWith(attachment: 'NONE' | 'STORED' | 'FAILED') {
  mutate.mockImplementation(
    (
      _input: unknown,
      opts: { onSuccess: (r: { id: string; attachment: string }) => void },
    ) => opts.onSuccess({ id: 'req-1', attachment }),
  );
  fill();
  chooseCategory();
  fireEvent.click(screen.getByRole('button', { name: 'support.submit' }));
}

function fill() {
  fireEvent.change(screen.getByLabelText('support.titleLabel'), {
    target: { value: 'It broke' },
  });
  fireEvent.change(screen.getByLabelText('support.contentLabel'), {
    target: { value: 'Here is what happened.' },
  });
}

describe('SupportPage', () => {
  beforeEach(() => {
    mutate.mockReset();
    state.isPending = false;
    state.isError = false;
    state.error = undefined;
    state.attachmentsEnabled = true;
    state.settingsError = false;
  });

  it('counts CODE POINTS, so emoji do not eat two characters each', () => {
    render(<SupportPage />);
    fireEvent.change(screen.getByLabelText('support.titleLabel'), {
      target: { value: '😀😀😀' },
    });
    // `value.length` would say 6 here. The server counts 3, so showing 6
    // would cut the user off at half the real limit.
    expect(screen.getByText('3 / 120')).toBeInTheDocument();
  });

  it('blocks submission past the cap instead of letting the server reject it', () => {
    render(<SupportPage />);
    fill();
    chooseCategory();
    fireEvent.change(screen.getByLabelText('support.titleLabel'), {
      target: { value: 'x'.repeat(121) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'support.submit' }));
    expect(mutate).not.toHaveBeenCalled();
  });

  it('requires a category — there is no silent default', () => {
    render(<SupportPage />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'support.submit' }));
    expect(mutate).not.toHaveBeenCalled();
  });

  it('keeps the submit button reachable and says what is blocking', async () => {
    // A disabled button is out of the tab order, so a keyboard or
    // screen-reader user could never hear why nothing happens. Submitting
    // raises an alert and moves focus to the field at fault instead.
    render(<SupportPage />);
    fill();
    const submit = screen.getByRole('button', { name: 'support.submit' });
    expect(submit).toBeEnabled();

    fireEvent.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'support.completeRequired',
    );
    expect(mutate).not.toHaveBeenCalled();
  });

  it('moves focus to the field that is blocking', async () => {
    // Focus on the CATEGORY trigger cannot be asserted here — the Radix
    // Select is mocked, so its ref does not exist — so this pins the title
    // path, which exercises the same mechanism.
    render(<SupportPage />);
    chooseCategory();
    fireEvent.change(screen.getByLabelText('support.contentLabel'), {
      target: { value: 'Details.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'support.submit' }));
    await waitFor(() =>
      expect(screen.getByLabelText('support.titleLabel')).toHaveFocus(),
    );
  });

  it('KEEPS what the user typed when the submission fails', () => {
    // The whole point of the error handling: a rate limit or a network blip
    // must never cost someone 4000 characters.
    state.isError = true;
    render(<SupportPage />);
    fill();
    expect(screen.getByLabelText('support.contentLabel')).toHaveValue(
      'Here is what happened.',
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('hides the attachment control when the deployment cannot store one', () => {
    // Offering a control that always fails is worse than not offering it.
    state.attachmentsEnabled = false;
    render(<SupportPage />);
    expect(screen.queryByText('support.screenshotLabel')).toBeNull();
  });

  it('shows the attachment control when storage is configured', () => {
    render(<SupportPage />);
    expect(screen.getByText('support.screenshotLabel')).toBeInTheDocument();
  });

  it('sends trimmed values plus the build label', () => {
    render(<SupportPage />);
    fireEvent.change(screen.getByLabelText('support.titleLabel'), {
      target: { value: '  It broke  ' },
    });
    fireEvent.change(screen.getByLabelText('support.contentLabel'), {
      target: { value: '  Here is what happened.\n' },
    });
    chooseCategory('DATA');
    fireEvent.click(screen.getByRole('button', { name: 'support.submit' }));

    expect(mutate).toHaveBeenCalledTimes(1);
    const [input] = mutate.mock.calls[0] as [Record<string, unknown>];
    expect(input).toMatchObject({
      type: 'HELP',
      category: 'DATA',
      title: 'It broke',
      content: 'Here is what happened.',
      screenshot: null,
      appVersion: 'v1.0.202609010000',
    });
  });

  it('confirms a successful submission', () => {
    render(<SupportPage />);
    submitWith('NONE');
    expect(screen.getByText('support.sentTitle')).toBeInTheDocument();
    // The form is gone — there is no history view to return to.
    expect(screen.queryByLabelText('support.titleLabel')).toBeNull();
  });

  it('says so when the report saved but the screenshot did not', () => {
    // The whole reason the outcome is a tri-state rather than a boolean: the
    // user's message may refer to an image that was not stored.
    render(<SupportPage />);
    submitWith('FAILED');
    expect(
      screen.getByText('support.sentWithoutScreenshot'),
    ).toBeInTheDocument();
  });

  it('does NOT show the failed-screenshot notice on a clean success', () => {
    render(<SupportPage />);
    submitWith('STORED');
    expect(screen.queryByText('support.sentWithoutScreenshot')).toBeNull();
  });

  it('keeps the confirmation as the page heading, not a status region', async () => {
    // An explicit ARIA role would REPLACE the implicit heading role, leaving
    // the success view with no h1 and breaking heading navigation.
    render(<SupportPage />);
    submitWith('NONE');
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 1, name: 'support.sentTitle' }),
      ).toBeInTheDocument(),
    );
  });

  it('returns focus to the picker after a screenshot is removed', async () => {
    // The third view swap: removing a file unmounts the focused button.
    render(<SupportPage />);
    const input = screen.getByLabelText('support.screenshotLabel', {
      selector: 'input',
    });
    const png = new File([new Uint8Array(4)], 'shot.png', {
      type: 'image/png',
    });
    fireEvent.change(input, { target: { files: [png] } });
    fireEvent.click(
      screen.getByRole('button', { name: 'support.screenshotRemove' }),
    );
    await waitFor(() =>
      expect(
        screen.getByLabelText('support.screenshotLabel', { selector: 'input' }),
      ).toHaveFocus(),
    );
  });

  it('moves focus to the confirmation, then back to the form', async () => {
    // Both swaps unmount the focused element. Without an explicit move focus
    // falls to <body>: silent for a screen reader. This is asserted because
    // the "send another" half was once written as a synchronous focus() call
    // that was a no-op — the input had not mounted yet.
    render(<SupportPage />);
    submitWith('NONE');
    await waitFor(() =>
      expect(screen.getByText('support.sentTitle')).toHaveFocus(),
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'support.submitAnother' }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('support.titleLabel')).toHaveFocus(),
    );
  });

  it('offers the attachment control but disables it while settings load', () => {
    // "Not loaded yet" is not "unavailable": hiding here would silently deny
    // the feature on a slow fetch and pop the control in mid-typing.
    state.attachmentsEnabled = undefined;
    render(<SupportPage />);
    expect(screen.getByText('support.screenshotLabel')).toBeInTheDocument();
    expect(
      screen.getByLabelText('support.screenshotLabel', { selector: 'input' }),
    ).toBeDisabled();
  });

  it('offers the control when settings could not be loaded at all', () => {
    // A dead end would be worse: the report saves either way, and the server
    // reports FAILED if storage really is unconfigured.
    state.attachmentsEnabled = undefined;
    state.settingsError = true;
    render(<SupportPage />);
    expect(
      screen.getByLabelText('support.screenshotLabel', { selector: 'input' }),
    ).toBeEnabled();
  });

  it('lets a rejected file be re-picked', () => {
    // The input keeps its value after a rejection, so without a reset
    // choosing the SAME file again fires no change event and the error looks
    // stuck.
    render(<SupportPage />);
    const input = screen.getByLabelText('support.screenshotLabel', {
      selector: 'input',
    }) as HTMLInputElement;
    const bad = new File([new Uint8Array(4)], 'shot.gif', {
      type: 'image/gif',
    });
    fireEvent.change(input, { target: { files: [bad] } });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'support.error.unsupportedImage',
    );
    expect(input.value).toBe('');
  });

  it('does not nag before the user has tried to submit', () => {
    render(<SupportPage />);
    fill();
    expect(screen.queryByText('support.completeRequired')).toBeNull();
  });

  it('returns to an empty form on "send another"', () => {
    render(<SupportPage />);
    submitWith('NONE');
    fireEvent.click(
      screen.getByRole('button', { name: 'support.submitAnother' }),
    );

    expect(screen.getByLabelText('support.titleLabel')).toHaveValue('');
    expect(screen.getByLabelText('support.contentLabel')).toHaveValue('');
    // A second report must not silently reuse the first one's category.
    expect(screen.getByLabelText('support.categoryLabel')).toHaveValue('');
  });

  it('rejects an oversized image locally, before any upload', () => {
    render(<SupportPage />);
    const input = screen.getByLabelText('support.screenshotLabel', {
      selector: 'input',
    });
    const huge = new File([new Uint8Array(6 * 1024 * 1024)], 'big.png', {
      type: 'image/png',
    });
    fireEvent.change(input, { target: { files: [huge] } });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'support.error.tooLarge',
    );
    expect(mutate).not.toHaveBeenCalled();
  });
});
