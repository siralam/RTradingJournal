import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';
import { LegalPage } from './LegalPage';
import { LEGAL_CONTACT_EMAIL } from './legalMeta';

const renderAt = (path: string) =>
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[path]}>
        <LegalPage />
      </MemoryRouter>
    </I18nextProvider>,
  );

describe('LegalPage', () => {
  it('loads the lazy legal bundle and renders both policies', async () => {
    renderAt('/legal');

    // Gated on the dynamic import: before it resolves the page must not
    // render raw translation keys.
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Privacy Policy' }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole('heading', { name: 'Terms of Service' }),
    ).toBeInTheDocument();
  });

  it('gives both policies the anchor ids the footer links to', async () => {
    const { container } = renderAt('/legal');

    await waitFor(() => {
      expect(container.querySelector('#privacy')).not.toBeNull();
    });
    expect(container.querySelector('#terms')).not.toBeNull();
  });

  it('interpolates the contact address into the policy text', async () => {
    renderAt('/legal');

    // The address lives in one constant, not in the locale bundles. If the
    // interpolation breaks, the policy would publish a literal
    // "{{contactEmail}}" as the way to exercise a GDPR right.
    await waitFor(() => {
      expect(
        screen.getAllByText(new RegExp(LEGAL_CONTACT_EMAIL)).length,
      ).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/\{\{contactEmail\}\}/)).toBeNull();
  });

  it('credits the source the policies were adapted from', async () => {
    renderAt('/legal');

    // CC BY 4.0 requires the attribution; it is a licence term, not styling.
    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: /Basecamp open-source policies/i }),
      ).toHaveAttribute('href', 'https://github.com/basecamp/policies');
    });
  });

  it('offers a way back to the app, since it has no app chrome', async () => {
    renderAt('/legal');

    await waitFor(() => {
      expect(
        screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/'),
      ).toBe(true);
    });
  });
});
