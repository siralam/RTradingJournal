/**
 * The open-positions "Cost" cell stacks two figures: the average cost (units
 * held now) on top and the diluted cost (break-even after the P&L already
 * taken, ADR-77) muted beneath it. Both are money-like, so both hide behind
 * `****` when amounts are masked. When the two print the same, only the
 * average cost shows (one line, no hover hint).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { MaskingProvider } from '../../masking-context';
import { Decimal } from '../../utils/decimal';
import type { OpenPosition } from '../../types';
import { PositionTable } from './PositionTable';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'en' },
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

vi.mock('../../hooks', () => ({
  useUserTimezone: () => 'UTC',
}));

const noop = () => {};

// Real NOW case: 200 held at avg 129.131, realised −1756.2 → diluted 137.912.
const position = {
  id: 'p1',
  ticker: 'NOW',
  assetType: 'STOCK',
  currency: 'USD',
  assetName: null,
  tags: [],
  entryDate: '2026-08-25T00:00:00.000Z',
  lastTransactionDate: '2026-08-26T00:00:00.000Z',
  benchmark: null,
  targetNavPercent: null,
  initialStopLoss: null,
  currentStopLoss: null,
  quantity: new Decimal('200'),
  initialEntry: new Decimal('129.127'),
  avgEntry: new Decimal('129.131'),
  realisedPnl: new Decimal('-1756.2'),
  currentPrice: new Decimal('132.53'),
  change: null,
  changePercent: null,
  marketValue: new Decimal('26506'),
  marketValueInBase: new Decimal('26506'),
  totalPnl: new Decimal('-1076.4'),
  unrealisedPnl: new Decimal('679.8'),
  lifetimeCostBasis: new Decimal('58107.15'),
  percentOfNav: null,
  riskInR: null,
  positionSizeInR: null,
  isOpen: true,
  benchmarkPriceAtEntry: null,
  benchmarkPriceAtWindowEnd: null,
} as unknown as OpenPosition;

function costCell(overrides: Partial<OpenPosition> = {}) {
  const { container } = render(
    <MaskingProvider>
      <PositionTable
        positions={[{ ...position, ...overrides }]}
        tags={[]}
        baseCurrency="USD"
        fxRates={null}
        selectedIds={new Set<string>()}
        onToggleSelect={noop}
        selectAllChecked={false}
        onSelectAllChange={noop}
        onView={noop}
        onAddTransaction={noop}
        sortBy={null}
        sortDir="desc"
        onSortChange={noop}
        onPerfCycle={noop}
        onNavCycle={noop}
        deltaMode="pct"
        onToggleDeltaMode={noop}
      />
    </MaskingProvider>,
  );
  const headers = [...container.querySelectorAll('thead th')].map(
    (th) => th.textContent,
  );
  const index = headers.indexOf('positions.cost');
  const cell = container.querySelectorAll('tbody tr td')[index];
  return [...cell.querySelectorAll('span')].map((s) => s.textContent);
}

describe('PositionTable cost cell', () => {
  beforeEach(() => localStorage.clear());

  it('shows the average cost first and the diluted cost second', () => {
    expect(costCell()).toEqual(['129.131', '137.912']);
  });

  it('shows only the average cost when nothing has been realised', () => {
    expect(costCell({ realisedPnl: new Decimal('0') })).toEqual(['129.131']);
  });

  it('masks the single cost when amounts are hidden', () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    expect(costCell({ realisedPnl: new Decimal('0') })).toEqual(['****']);
  });

  it('masks both costs when amounts are hidden', () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    expect(costCell()).toEqual(['****', '****']);
  });
});
