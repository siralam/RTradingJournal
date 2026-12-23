import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}));

vi.mock('../hooks', () => ({
  useAuthProfile: () => ({ data: { email: 'user@example.com' } }),
  useUserSettings: () => ({ data: { displayName: 'Trader' } }),
}));

vi.mock('../masking-context', () => ({
  useMasking: () => ({ masked: false, toggleMasked: vi.fn() }),
}));

vi.mock('../hooks/useThemeToggle', () => ({
  useThemeToggle: () => ({ theme: 'light', toggleTheme: vi.fn() }),
}));

vi.mock('./NotificationBell', () => ({
  NotificationBell: () => <button type="button" aria-label="notifications" />,
}));

import { AppHeader } from './AppHeader';

describe('AppHeader responsive desktop layout', () => {
  it('renders a single non-overlapping desktop tablist with wrapping row-2 layout below xl', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/broker-sync']}>
        <AppHeader
          mobileMenuOpen={false}
          onMobileMenuOpenChange={vi.fn()}
          onShowImport={vi.fn()}
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );

    const tablists = screen.getAllByRole('tablist');
    expect(tablists).toHaveLength(1);

    const tabs = tablists[0].querySelectorAll('a');
    expect(tabs).toHaveLength(6);
    for (const tab of tabs) {
      expect(tab.className).toContain('whitespace-nowrap');
      expect(tab.className).toContain('shrink-0');
    }

    const desktopRow = container.querySelector(
      '.md\\:flex-wrap.xl\\:flex-nowrap',
    );
    expect(desktopRow).not.toBeNull();
  });
});
