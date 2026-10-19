import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Decimal } from '../../utils/decimal';
import type { Tag } from '../../types';
import type { TagExposureInput } from './tagExposure';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) =>
      opts && 'count' in opts ? `${String(opts.count)} pos` : k,
    i18n: { language: 'en' },
  }),
}));

import { TagExposureCard } from './TagExposureCard';
import { MaskingProvider } from '../../masking-context';

const D = (v: string) => new Decimal(v);

const TAGS: Tag[] = [
  { id: 't1', name: 'AI', color: '#3b82f6', createdAt: '2026-01-01T00:00:00Z' },
  {
    id: 't2',
    name: 'HODL',
    color: '#22c55e',
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const POSITIONS: TagExposureInput[] = [
  { tags: ['t1'], marketValueInBase: D('182400.4'), percentOfNav: D('21.3') },
  { tags: ['t1', 't2'], marketValueInBase: D('60000'), percentOfNav: D('7') },
  { tags: ['t2'], marketValueInBase: D('1200.6'), percentOfNav: D('0.14') },
];

describe('TagExposureCard', () => {
  it('renders one overlapping row per tag: chip · count · bar · 0dp value · 1dp %', () => {
    const { container } = render(
      <MaskingProvider>
        <TagExposureCard positions={POSITIONS} tags={TAGS} currency="HKD" />
      </MaskingProvider>,
    );

    expect(screen.getByText('dashboard.exposureByTag')).toBeInTheDocument();
    expect(screen.getByText('dashboard.exposureByTagNote')).toBeInTheDocument();

    const rows = container.querySelectorAll('.ds-tag-exposure-row');
    expect(rows).toHaveLength(2);

    // Sorted by exposure desc; money rounds to 0 dp, percent to 1 dp.
    const first = rows[0];
    expect(first.querySelector('.ds-tag')?.textContent).toBe('AI');
    expect(first.querySelector('.ds-tag-exposure-count')?.textContent).toBe(
      '2 pos',
    );
    expect(first.querySelector('.ds-tag-exposure-value')?.textContent).toBe(
      'HK$242,400',
    );
    expect(first.querySelector('.ds-tag-exposure-pct')?.textContent).toBe(
      '28.3%',
    );

    const second = rows[1];
    expect(second.querySelector('.ds-tag')?.textContent).toBe('HODL');
    expect(second.querySelector('.ds-tag-exposure-value')?.textContent).toBe(
      'HK$61,201',
    );

    // Bars scale against the largest tag: AI full, HODL ≈ 25.2%.
    const fills = container.querySelectorAll('.ds-meter-fill');
    // (jsdom normalises the serialized "100.0%" to "100%".)
    expect((fills[0] as HTMLElement).style.width).toBe('100%');
    expect((fills[1] as HTMLElement).style.width).toBe('25.2%');
  });

  it('renders nothing when no open position carries a known tag', () => {
    const { container } = render(
      <MaskingProvider>
        <TagExposureCard
          positions={[
            { tags: [], marketValueInBase: D('500'), percentOfNav: D('5') },
          ]}
          tags={TAGS}
          currency="HKD"
        />
      </MaskingProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the unavailable note (no rows) when a live-price gap nulls a mark-to-market value', () => {
    const { container } = render(
      <MaskingProvider>
        <TagExposureCard
          positions={[
            // Gap row: the server withholds mark-to-market + %NAV (null on
            // EVERY row while any price is missing).
            { tags: ['t1'], marketValueInBase: null, percentOfNav: null },
            { tags: ['t2'], marketValueInBase: D('100'), percentOfNav: null },
          ]}
          tags={TAGS}
          currency="HKD"
        />
      </MaskingProvider>,
    );
    expect(screen.getByText('dashboard.exposureByTag')).toBeInTheDocument();
    expect(
      screen.getByText('dashboard.exposureByTagUnavailable'),
    ).toBeInTheDocument();
    expect(container.querySelectorAll('.ds-tag-exposure-row')).toHaveLength(0);
  });

  it('renders nothing in the gap state when no position carries a known tag anyway', () => {
    const { container } = render(
      <MaskingProvider>
        <TagExposureCard
          positions={[
            { tags: [], marketValueInBase: null, percentOfNav: null },
          ]}
          tags={TAGS}
          currency="HKD"
        />
      </MaskingProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
