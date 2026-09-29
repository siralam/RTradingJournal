import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../../i18n';
import { initialOnboardingState } from '../useOnboarding';
import { PasswordEntryScreen } from './PasswordEntryScreen';

const forgotPassword = vi.fn();
vi.mock('../../../utils/api/auth', () => ({
  forgotPassword: (email: string) => forgotPassword(email),
  googleSignIn: vi.fn(),
  loginWithOptionalToken: vi.fn(),
}));

function renderScreen() {
  const dispatch = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <PasswordEntryScreen
        state={{
          ...initialOnboardingState,
          screen: 'password-entry',
          email: 'alice@example.com',
        }}
        dispatch={dispatch}
      />
    </I18nextProvider>,
  );
  return dispatch;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  forgotPassword.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('PasswordEntryScreen — Forgot password cooldown', () => {
  it('sends one request, then shows a 60s countdown instead of the link', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const dispatch = renderScreen();

    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));

    expect(forgotPassword).toHaveBeenCalledTimes(1);
    expect(forgotPassword).toHaveBeenCalledWith('alice@example.com');
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'setBanner' }),
    );
    // The same button now shows the countdown and does nothing. Focus stays
    // on it (no phone keyboard popping up over the banner).
    const cooling = screen.getByRole('button', { name: 'Resend link in 60s' });
    expect(cooling).toHaveAttribute('aria-disabled', 'true');
    expect(cooling).toHaveFocus();

    await user.click(cooling);
    expect(forgotPassword).toHaveBeenCalledTimes(1);
  });

  it('starts the countdown again when the server answers', async () => {
    let answer: () => void = () => {};
    forgotPassword.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderScreen();

    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getByText('Resend link in 55s')).toBeInTheDocument();

    await act(async () => {
      answer();
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.getByText('Resend link in 59s')).toBeInTheDocument();
  });

  it('counts down, and brings the link back when the time is up', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderScreen();

    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(screen.getByText('Resend link in 40s')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(40_000);
    });
    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(forgotPassword).toHaveBeenCalledTimes(2);
  });
});
