import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RangeDropdown } from './RangeDropdown';
import type { ChartRangeState } from './usePerformanceChartState';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'en' },
  }),
}));

const value: ChartRangeState = {
  timeframe: 'YTD',
  customFrom: '',
  customTo: '',
};

const noop = () => {};

describe('RangeDropdown keyboard accessibility', () => {
  it('Escape from inside the popover closes it and refocuses the trigger', async () => {
    const user = userEvent.setup();
    render(<RangeDropdown value={value} onChange={noop} minDay={null} />);
    const trigger = screen.getByRole('button', { name: /dashboard\.range/ });

    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();

    // Move focus into the popover (first preset button), then Escape.
    await user.tab();
    expect(trigger).not.toHaveFocus();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('tabbing past the popover closes it instead of leaving it floating', async () => {
    const user = userEvent.setup();
    render(
      <>
        <RangeDropdown value={value} onChange={noop} minDay={null} />
        <button type="button">after</button>
      </>,
    );
    await user.click(screen.getByRole('button', { name: /dashboard\.range/ }));
    expect(screen.getByRole('menu')).toBeInTheDocument();

    // Tab through the presets + custom inputs until focus leaves the wrap;
    // the bounded loop keeps the test robust to preset-count changes.
    for (let i = 0; i < 20 && screen.queryByRole('menu') !== null; i++) {
      await user.tab();
    }
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
