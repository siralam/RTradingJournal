import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import i18n from '../../i18n';
import { ApiError } from '../../utils/api/client';
import {
  RESET_TOKEN_STORAGE_KEY,
  ResetPasswordDialog,
} from './ResetPasswordDialog';

const resetPassword = vi.fn();
vi.mock('../../utils/api/auth', () => ({
  resetPassword: (payload: unknown) => resetPassword(payload),
}));

const NEW_PASSWORD = 'NewPassw0rd!';

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <div>front page</div> },
      { path: '/login', element: <div>login page</div> },
      { path: '/reset-password', element: <ResetPasswordDialog /> },
    ],
    { initialEntries: [path] },
  );
  render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
  return router;
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('New password'), NEW_PASSWORD);
  await user.type(screen.getByLabelText('Confirm new password'), NEW_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Save new password' }));
}

beforeEach(() => {
  resetPassword.mockReset();
});

afterEach(() => {
  sessionStorage.clear();
});

describe('ResetPasswordDialog', () => {
  it('takes the token out of the address and keeps it for this tab', async () => {
    const router = renderAt('/reset-password?token=abc123');
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(router.state.location.pathname).toBe('/reset-password');
    expect(router.state.historyAction).toBe('REPLACE');
    expect(sessionStorage.getItem(RESET_TOKEN_STORAGE_KEY)).toBe('abc123');
    expect(
      screen.getByRole('dialog', { name: 'Reset your password' }),
    ).toBeInTheDocument();
  });

  it('still has the token after a refresh (read back from this tab)', async () => {
    sessionStorage.setItem(RESET_TOKEN_STORAGE_KEY, 'stored-token');
    resetPassword.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderAt('/reset-password');
    await fillAndSubmit(user);
    expect(resetPassword).toHaveBeenCalledWith({
      token: 'stored-token',
      newPassword: NEW_PASSWORD,
    });
  });

  it('keeps the save button off until the passwords are valid and match', async () => {
    const user = userEvent.setup();
    renderAt('/reset-password?token=abc123');
    const save = screen.getByRole('button', { name: 'Save new password' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('New password'), NEW_PASSWORD);
    await user.type(screen.getByLabelText('Confirm new password'), 'other');
    expect(save).toBeDisabled();
  });

  it('saves the password, forgets the token, and offers the sign-in', async () => {
    resetPassword.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const router = renderAt('/reset-password?token=abc123');
    await fillAndSubmit(user);

    expect(resetPassword).toHaveBeenCalledWith({
      token: 'abc123',
      newPassword: NEW_PASSWORD,
    });
    expect(await screen.findByText('Password updated')).toBeInTheDocument();
    expect(sessionStorage.getItem(RESET_TOKEN_STORAGE_KEY)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(router.state.location.pathname).toBe('/login');
  });

  it('says the link does not work when the server refuses the token', async () => {
    resetPassword.mockRejectedValue(
      new ApiError(401, 'Invalid or expired reset token'),
    );
    const user = userEvent.setup();
    const router = renderAt('/reset-password?token=old');
    await fillAndSubmit(user);

    expect(
      await screen.findByText('This link does not work'),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(RESET_TOKEN_STORAGE_KEY)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Go to log in' }));
    expect(router.state.location.pathname).toBe('/login');
  });

  it('asks for a different password when the new one is the current one', async () => {
    resetPassword.mockRejectedValue(
      new ApiError(400, 'New password must be different', {
        statusCode: 400,
        code: 'PASSWORD_REUSE',
      }),
    );
    const user = userEvent.setup();
    renderAt('/reset-password?token=abc123');
    await fillAndSubmit(user);

    expect(
      await screen.findByText(
        'The new password must be different from your current password.',
      ),
    ).toBeInTheDocument();
    // The link is still good: the form stays, and so does the token.
    expect(sessionStorage.getItem(RESET_TOKEN_STORAGE_KEY)).toBe('abc123');
    expect(
      screen.getByRole('button', { name: 'Save new password' }),
    ).toBeInTheDocument();
  });

  it('shows a general error for any other failure, without leaking server text', async () => {
    resetPassword.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderAt('/reset-password?token=abc123');
    await fillAndSubmit(user);
    expect(
      await screen.findByText('Something went wrong. Please try again.'),
    ).toBeInTheDocument();
  });

  it('shows the general error for a 400 that is not PASSWORD_REUSE', async () => {
    resetPassword.mockRejectedValue(
      new ApiError(400, 'token must be shorter than 256 characters', {
        statusCode: 400,
      }),
    );
    const user = userEvent.setup();
    renderAt('/reset-password?token=abc123');
    await fillAndSubmit(user);
    expect(
      await screen.findByText('Something went wrong. Please try again.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('token must be shorter than 256 characters'),
    ).toBeNull();
  });

  it('still works when sessionStorage is blocked', async () => {
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('blocked');
      });
    resetPassword.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const router = renderAt('/reset-password?token=abc123');
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await fillAndSubmit(user);
    expect(resetPassword).toHaveBeenCalledWith({
      token: 'abc123',
      newPassword: NEW_PASSWORD,
    });
    setItem.mockRestore();
  });

  it('explains what to do when opened without a token', () => {
    renderAt('/reset-password');
    expect(screen.getByText('This link does not work')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save new password' }),
    ).toBeNull();
  });

  it('closes to the front page and forgets the token', async () => {
    const user = userEvent.setup();
    const router = renderAt('/reset-password?token=abc123');
    await waitFor(() =>
      expect(sessionStorage.getItem(RESET_TOKEN_STORAGE_KEY)).toBe('abc123'),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(sessionStorage.getItem(RESET_TOKEN_STORAGE_KEY)).toBeNull();
  });
});
