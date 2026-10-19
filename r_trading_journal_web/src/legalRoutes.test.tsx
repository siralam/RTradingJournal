import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from './i18n';
import { Navigate } from 'react-router-dom';
import { LegalPage } from './components/legal/LegalPage';

/**
 * `/privacy` and `/terms` are externally-facing URLs: Google's OAuth console
 * field, app-store listings, and anyone who simply guesses them. They are
 * redirects declared ABOVE the `*` catch-all in App.tsx, and the thing that
 * silently regresses is their ORDER — moved below the catch-all they would
 * still exist and never match, sending a signed-out visitor to the login
 * screen as if no policy existed.
 *
 * The routes are rebuilt here in the same order rather than imported, because
 * App.tsx's router is module-level and pulls in the whole authenticated app.
 */
const routes = [
  { path: '/legal', element: <LegalPage /> },
  { path: '/privacy', element: <Navigate to="/legal#privacy" replace /> },
  { path: '/terms', element: <Navigate to="/legal#terms" replace /> },
  { path: '*', element: <Navigate to="/" replace /> },
];

const renderAt = (path: string) => {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
  return router;
};

describe('legal shortcut routes', () => {
  it.each([
    ['/privacy', '/legal', '#privacy'],
    ['/terms', '/legal', '#terms'],
  ])('%s lands on the policy page', async (from, pathname, hash) => {
    const router = renderAt(from);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(pathname);
    });
    expect(router.state.location.hash).toBe(hash);
    // Proves it reached the real page, not the catch-all.
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Privacy Policy' }),
      ).toBeInTheDocument();
    });
  });

  it('still sends an unknown path to the catch-all', () => {
    const router = renderAt('/no-such-page');
    expect(router.state.location.pathname).toBe('/');
  });
});
