import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { I18nextProvider } from 'react-i18next';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import i18n, { PREFERRED_LANGUAGE_STORAGE_KEY } from '../../i18n';
import { AuthContext } from '../../auth-context';
import { THEME_STORAGE_KEY } from '../../utils/theme';
import type { Screen } from '../auth/useOnboarding';

// The real card talks to the server (Turnstile, Google). Here it is a stub
// that can move to any screen, so the dialog's closing rules can be tested.
vi.mock('../auth/OnboardingCard', () => ({
  OnboardingCard: ({
    onScreenChange,
  }: {
    onScreenChange?: (screen: Screen) => void;
  }) => {
    useEffect(() => onScreenChange?.('email'), [onScreenChange]);
    return (
      <div>
        <button type="button" onClick={() => onScreenChange?.('otp')}>
          go to otp
        </button>
        <button type="button" onClick={() => onScreenChange?.('success')}>
          go to success
        </button>
      </div>
    );
  },
}));

// The previews have their own tests (preview/*.test.*).
vi.mock('./preview/DashboardPreview', () => ({
  DashboardPreview: () => <div data-testid="dashboard-preview" />,
}));
vi.mock('./preview/BenchmarksPreview', () => ({
  BenchmarksPreview: () => <div data-testid="benchmarks-preview" />,
}));
vi.mock('./preview/TagsPreview', () => ({
  TagsPreview: () => <div data-testid="tags-preview" />,
}));
vi.mock('./preview/AssetsPreview', () => ({
  AssetsPreview: () => <div data-testid="assets-preview" />,
}));
vi.mock('./preview/CurrenciesPreview', () => ({
  CurrenciesPreview: () => <div data-testid="currencies-preview" />,
}));
vi.mock('./preview/StrategiesPreview', () => ({
  StrategiesPreview: () => <div data-testid="strategies-preview" />,
}));
vi.mock('./preview/RiskPreview', () => ({
  RiskPreview: () => <div data-testid="risk-preview" />,
}));
vi.mock('./preview/ImportPreview', () => ({
  ImportPreview: () => <div data-testid="import-preview" />,
}));

import { LandingPage } from './LandingPage';
import { signedOutView } from './signedOutView';

const auth = {
  isAuthenticated: false,
  handleLogin: vi.fn(),
  handleLogout: vi.fn(),
  rotateToken: vi.fn(),
};

/** The public paths, wired the way the app layout wires them. */
function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <LandingPage dialog={null} /> },
      { path: '/login', element: <LandingPage dialog="signIn" /> },
      {
        path: '/reset-password',
        element: <LandingPage dialog="resetPassword" />,
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <I18nextProvider i18n={i18n}>
      <AuthContext.Provider value={auth}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </I18nextProvider>,
  );
  return router;
}

const dialog = () =>
  screen.queryByRole('dialog', { name: 'Log in or sign up' });

afterEach(async () => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  await i18n.changeLanguage('en');
});

describe('LandingPage', () => {
  it('shows no dialog at /', () => {
    renderAt('/');
    expect(dialog()).toBeNull();
  });

  it.each(['Log in', 'Sign up', 'Get started'])(
    '"%s" opens the sign-in dialog at /login',
    async (name) => {
      const user = userEvent.setup();
      const router = renderAt('/');
      await user.click(screen.getAllByRole('button', { name })[0]);
      expect(router.state.location.pathname).toBe('/login');
      expect(dialog()).toBeInTheDocument();
    },
  );

  it('steps back when closing a dialog it opened', async () => {
    const user = userEvent.setup();
    const router = renderAt('/');
    await user.click(screen.getAllByRole('button', { name: 'Log in' })[0]);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(dialog()).toBeNull());
    expect(router.state.location.pathname).toBe('/');
    expect(router.state.historyAction).toBe('POP');
  });

  it('opens the dialog straight away at /login, and closes to /', async () => {
    const user = userEvent.setup();
    const router = renderAt('/login');
    expect(dialog()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(router.state.location.pathname).toBe('/');
  });

  it('cannot be closed on the success screen', async () => {
    const user = userEvent.setup();
    const router = renderAt('/login');
    await user.click(screen.getByRole('button', { name: 'go to success' }));
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    await user.keyboard('{Escape}');
    expect(dialog()).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('closes on a background click on the email screen', async () => {
    const user = userEvent.setup();
    renderAt('/login');
    await user.pointer({
      keys: '[MouseLeft]',
      target: document.querySelector('.lp-scrim')!,
    });
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it('stays open on the success screen even when Back changes the URL', async () => {
    const user = userEvent.setup();
    const router = renderAt('/');
    await user.click(screen.getAllByRole('button', { name: 'Log in' })[0]);
    await user.click(screen.getByRole('button', { name: 'go to success' }));
    await router.navigate(-1);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(dialog()).toBeInTheDocument();
  });

  it('keeps the dialog open on a background click past the email screen', async () => {
    const user = userEvent.setup();
    renderAt('/login');
    await user.click(screen.getByRole('button', { name: 'go to otp' }));
    const scrim = document.querySelector('.lp-scrim');
    expect(scrim).not.toBeNull();
    await user.pointer({ keys: '[MouseLeft]', target: scrim! });
    expect(dialog()).toBeInTheDocument();
  });

  it('saves a language pick on this device', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await user.click(screen.getByRole('button', { name: 'Language: English' }));
    await user.click(screen.getByRole('menuitemradio', { name: '繁體中文' }));
    await waitFor(() => expect(i18n.language).toBe('zh-TW'));
    expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe('zh-TW');
    expect(document.documentElement.lang).toBe('zh-TW');
  });

  it('saves a theme pick on this device', async () => {
    const user = userEvent.setup();
    renderAt('/');
    const top = screen.getByRole('banner');
    await user.click(
      within(top).getByRole('button', { name: 'Switch to dark mode' }),
    );
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('links the footer to the legal pages', () => {
    renderAt('/');
    const footer = screen.getByRole('contentinfo');
    expect(
      within(footer).getByRole('link', { name: 'Privacy' }),
    ).toHaveAttribute('href', '/legal#privacy');
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute(
      'href',
      '/legal#terms',
    );
  });
});

describe('LandingPage at /reset-password', () => {
  it('shows the reset dialog, and "Go to log in" swaps it for the sign-in dialog', async () => {
    const user = userEvent.setup();
    const router = renderAt('/reset-password');
    expect(
      screen.getByRole('dialog', { name: 'Reset your password' }),
    ).toBeInTheDocument();
    expect(dialog()).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Go to log in' }));
    expect(router.state.location.pathname).toBe('/login');
    expect(dialog()).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Reset your password' }),
      ).toBeNull(),
    );
  });
});

describe('signedOutView', () => {
  it('shows the front page at /, /login and /reset-password, and sends other pages to sign in', () => {
    expect(signedOutView('/')).toEqual({ kind: 'landing', dialog: null });
    expect(signedOutView('/login')).toEqual({
      kind: 'landing',
      dialog: 'signIn',
    });
    expect(signedOutView('/reset-password')).toEqual({
      kind: 'landing',
      dialog: 'resetPassword',
    });
    expect(signedOutView('/positions')).toEqual({ kind: 'signIn' });
    expect(signedOutView('/settings/profile')).toEqual({ kind: 'signIn' });
  });
});
