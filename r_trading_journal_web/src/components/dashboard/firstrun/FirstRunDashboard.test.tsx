import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

// Hoisted so the vi.mock factory (lifted above imports) can reference it.
const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }));

// `t` echoes the key (interpolating `{{app}}` when present), so assertions can
// target stable key strings instead of copy that may change.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) =>
      opts && 'app' in opts ? `${k}:${String(opts.app)}` : k,
    i18n: { language: 'en' },
  }),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}));

import { FirstRunDashboard } from './FirstRunDashboard';

describe('FirstRunDashboard', () => {
  beforeEach(() => {
    navigateMock.mockClear();
  });

  it('renders all three cards as interactive routing buttons', () => {
    render(<FirstRunDashboard />);
    // All three cards now navigate (the AI card was wired in A2), so each is a
    // focusable <button> rather than an inert <div>.
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(
      screen.getByText('dashboard.firstRun.cardPositionTitle'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('dashboard.firstRun.cardCsvTitle'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('dashboard.firstRun.cardAiTitle'),
    ).toBeInTheDocument();
  });

  it('routes the "add position" card to the add-position dialog', () => {
    render(<FirstRunDashboard />);
    fireEvent.click(screen.getByText('dashboard.firstRun.cardPositionTitle'));
    expect(navigateMock).toHaveBeenCalledWith('/positions?action=add');
  });

  it('routes the "import CSV" card to the import wizard', () => {
    render(<FirstRunDashboard />);
    fireEvent.click(screen.getByText('dashboard.firstRun.cardCsvTitle'));
    expect(navigateMock).toHaveBeenCalledWith('/import');
  });

  it('deep-links the "import with AI" card straight into the AI flow', () => {
    render(<FirstRunDashboard />);
    fireEvent.click(screen.getByText('dashboard.firstRun.cardAiTitle'));
    expect(navigateMock).toHaveBeenCalledWith('/import?method=ai');
  });
});
