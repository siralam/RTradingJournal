import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatCard, StatCardSub } from './StatCard';
import { DeltaPill } from './DeltaPill';

describe('StatCard', () => {
  it('renders label, value, currency suffix and sub-line', () => {
    render(
      <StatCard label="Net asset value" value="HK$1,234.56" currency="HKD">
        <StatCardSub>As of today</StatCardSub>
      </StatCard>,
    );
    expect(screen.getByText('Net asset value')).toBeDefined();
    expect(screen.getByText('HK$1,234.56')).toBeDefined();
    expect(screen.getByText('HKD').className).toContain('ds-stat-ccy');
    expect(screen.getByText('As of today').className).toContain('ds-stat-sub');
  });

  it('applies pos/neg tone to the value, neutral when omitted', () => {
    const { rerender } = render(<StatCard label="P&L" value="+1" tone="pos" />);
    expect(screen.getByText('+1').className).toContain('ds-stat-value--pos');

    rerender(<StatCard label="P&L" value="−1" tone="neg" />);
    expect(screen.getByText('−1').className).toContain('ds-stat-value--neg');

    rerender(<StatCard label="P&L" value="0" />);
    expect(screen.getByText('0').className).not.toContain('ds-stat-value--');
  });

  it('renders the corner control slot', () => {
    render(<StatCard label="P&L" value="1" control={<button>XIRR</button>} />);
    expect(screen.getByRole('button', { name: 'XIRR' })).toBeDefined();
  });
});

describe('DeltaPill', () => {
  it('maps tone to modifier classes, neutral by default', () => {
    const { rerender } = render(<DeltaPill tone="pos">+5.00%</DeltaPill>);
    expect(screen.getByText('+5.00%').className).toContain('ds-delta--pos');

    rerender(<DeltaPill tone="neg">−5.00%</DeltaPill>);
    expect(screen.getByText('−5.00%').className).toContain('ds-delta--neg');

    rerender(<DeltaPill>--</DeltaPill>);
    const neutral = screen.getByText('--');
    expect(neutral.className).toContain('ds-delta');
    expect(neutral.className).not.toContain('ds-delta--');
  });
});
