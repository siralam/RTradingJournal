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

  it('renders all three cards; only the two routing ones are interactive buttons', () => {
    render(<FirstRunDashboard />);
    // The AI card is not built yet → rendered as a non-focusable <div>, so it
    // is NOT exposed as an actionable button (only the two routing cards are).
    expect(screen.getAllByRole('button')).toHaveLength(2);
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

  it('the AI card is a deliberate no-op (AI import not built yet — never navigates)', () => {
    render(<FirstRunDashboard />);
    fireEvent.click(screen.getByText('dashboard.firstRun.cardAiTitle'));
    expect(navigateMock).not.toHaveBeenCalled();
  });
});
