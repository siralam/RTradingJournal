import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AppFooter } from './AppFooter';
import { getAppVersion } from '../utils/appVersion';

/**
 * These cover the composition step, not the formatting — `appVersion.test.ts`
 * already covers the latter. Both assertions here guard a decision that is
 * easy to undo by accident in a later refactor.
 */

const renderFooter = () =>
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <AppFooter />
      </MemoryRouter>
    </I18nextProvider>,
  );

describe('AppFooter', () => {
  it('shows the version alone — no commit hash, no build-time suffix', () => {
    renderFooter();

    const version = screen.getByText(/^v\d+\.\d+\.\d{12}$/);
    expect(version).toBeInTheDocument();
    // The exact-match regex above is the assertion: anything appended (a
    // commit, a "(dev build)" marker) makes it fail.
  });

  it('dates the copyright from the build, never the viewer clock', () => {
    renderFooter();

    // The end year must come from the BUILD stamp. A clock-derived year would
    // claim the site was updated in a year nothing shipped, and would silently
    // change the rendered text on 1 January.
    const built = Number(getAppVersion().label.slice(-12, -8));
    const expected = built <= 2025 ? '2025' : `2025–${built}`;
    expect(screen.getByText(new RegExp(expected))).toBeInTheDocument();
  });

  it('links to both policy anchors', () => {
    renderFooter();

    expect(screen.getByRole('link', { name: /privacy/i })).toHaveAttribute(
      'href',
      '/legal#privacy',
    );
    expect(screen.getByRole('link', { name: /terms/i })).toHaveAttribute(
      'href',
      '/legal#terms',
    );
  });

  it('links to the Help & Feedback page', () => {
    // On a phone the footer is one of only two routes to this page (the
    // other is the account drawer), so losing this link hides the feature
    // entirely at that width.
    renderFooter();

    // Pinned to the English string: a bilingual regex would still pass if
    // the `en` key went missing.
    const link = screen.getByRole('link', { name: 'Help & Feedback' });
    expect(link).toHaveAttribute('href', '/support');
  });
});
