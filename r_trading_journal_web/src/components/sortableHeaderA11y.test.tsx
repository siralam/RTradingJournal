/**
 * App-wide sortable-header accessibility sweep: every sortable list-table
 * `<th>` exposes WAI-ARIA `aria-sort` (`ascending` / `descending` on the
 * active column, `none` on sortable-but-unsorted columns). Conventions under
 * test:
 * - PositionTable's dual Entry·Last-txn split header: ONE `<th>` carries two
 *   sort keys — its `aria-sort` reflects whichever key is active, and the
 *   active inner button is marked `aria-current` to say which one.
 * - The 4-state cycle headers (Performance, %NAV): the `<th>` covers both of
 *   the cycle's sort keys, and the button's accessible name appends the
 *   cycle hint (which is otherwise a hover-only `title`).
 * Header-level only — all tables render with empty data on purpose.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MaskingProvider } from '../masking-context';
import { PositionTable } from './positions/PositionTable';
import type {
  OpenPositionSortBy,
  OpenPositionSortDir,
} from './positions/PositionTable';
import { ClosedPositionTable } from './positions/ClosedPositionTable';
import type { ClosedPositionSortByOrNull } from './positions/ClosedPositionTable';
import { TransactionTable } from './transactions/TransactionTable';
import { CashflowTable } from './cashflows/CashflowTable';
import { FXConversionTable } from './fx-conversions/FXConversionTable';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'en' },
  }),
  // A transitive import pulls in `src/i18n`, which registers this plugin.
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

vi.mock('../hooks', () => ({
  useUserTimezone: () => 'UTC',
}));

const noop = () => {};

const renderWithMasking = (ui: ReactElement) =>
  render(<MaskingProvider>{ui}</MaskingProvider>);

/** The <th> owning the header button with the given accessible name. */
const thOfButton = (name: string | RegExp) =>
  screen.getByRole('button', { name }).closest('th');

const selectionProps = {
  selectedIds: new Set<string>(),
  onToggleSelect: noop,
  selectAllChecked: false,
  onSelectAllChange: noop,
};

// ── PositionTable (open positions) ──────────────────────────────────────────

const renderPositionTable = (
  sortBy: OpenPositionSortBy | null,
  sortDir: OpenPositionSortDir = 'desc',
) =>
  renderWithMasking(
    <PositionTable
      positions={[]}
      tags={[]}
      baseCurrency="USD"
      fxRates={null}
      {...selectionProps}
      onView={noop}
      onAddTransaction={noop}
      sortBy={sortBy}
      sortDir={sortDir}
      onSortChange={noop}
      onPerfCycle={noop}
      onNavCycle={noop}
      deltaMode="pct"
      onToggleDeltaMode={noop}
    />,
  );

describe('PositionTable header aria-sort', () => {
  it('marks every sortable th "none" when no explicit sort is active', () => {
    const { container } = renderPositionTable(null);
    const sortable = container.querySelectorAll('th[aria-sort]');
    // Date (split), Total P&L, Performance, %NAV, Size R.
    expect(sortable).toHaveLength(5);
    for (const th of sortable) {
      expect(th).toHaveAttribute('aria-sort', 'none');
    }
    expect(container.querySelector('[aria-current]')).toBeNull();
  });

  it('announces the active plain column and leaves the rest "none"', () => {
    renderPositionTable('totalPnl', 'desc');
    expect(thOfButton('positions.totalPnl')).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    expect(thOfButton(/positions\.sizeR/)).toHaveAttribute('aria-sort', 'none');
  });

  it('cycle headers: the th covers both keys and the button name includes the cycle hint', () => {
    renderPositionTable('benchmarkDiff', 'asc');
    // Sorting by the Δ key — the same Performance th announces it.
    const perfButton = screen.getByRole('button', {
      name: 'positions.vsBenchmark — positions.perfSortHint',
    });
    expect(perfButton.closest('th')).toHaveAttribute('aria-sort', 'ascending');
    // The %NAV cycle header stays "none".
    expect(
      screen
        .getByRole('button', {
          name: 'positions.percentNAV — positions.navSortHint',
        })
        .closest('th'),
    ).toHaveAttribute('aria-sort', 'none');
  });

  it('split date header: th reflects the active key, aria-current marks which one', () => {
    renderPositionTable('lastTransactionDate', 'desc');
    const lastTxn = screen.getByRole('button', {
      name: 'positions.lastTxn',
    });
    const entry = screen.getByRole('button', { name: 'positions.entry' });
    expect(lastTxn.closest('th')).toHaveAttribute('aria-sort', 'descending');
    expect(entry.closest('th')).toBe(lastTxn.closest('th'));
    expect(lastTxn).toHaveAttribute('aria-current', 'true');
    expect(entry).not.toHaveAttribute('aria-current');
  });
});

// ── ClosedPositionTable ─────────────────────────────────────────────────────

const renderClosedTable = (
  sortBy: ClosedPositionSortByOrNull,
  sortDir: 'asc' | 'desc' = 'desc',
) =>
  renderWithMasking(
    <ClosedPositionTable
      positions={[]}
      tags={[]}
      baseCurrency="USD"
      fxRates={null}
      rValue={null}
      {...selectionProps}
      onView={noop}
      onAddTransaction={noop}
      sortBy={sortBy}
      sortDir={sortDir}
      onSortChange={noop}
    />,
  );

describe('ClosedPositionTable header aria-sort', () => {
  it('marks the three sortable ths "none" without an explicit sort', () => {
    const { container } = renderClosedTable(null);
    const sortable = container.querySelectorAll('th[aria-sort]');
    expect(sortable).toHaveLength(3);
    for (const th of sortable) {
      expect(th).toHaveAttribute('aria-sort', 'none');
    }
  });

  it('announces the active column', () => {
    renderClosedTable('realisedPnl', 'asc');
    expect(thOfButton('positions.realisedPnl')).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(thOfButton('positions.entry')).toHaveAttribute('aria-sort', 'none');
    expect(thOfButton('positions.exit')).toHaveAttribute('aria-sort', 'none');
  });
});

// ── Single-date-sort tables (always-active sort key) ────────────────────────

describe('single-sort tables expose aria-sort on the date header', () => {
  const cases: Array<{
    name: string;
    render: (sortDir: 'asc' | 'desc') => { container: HTMLElement };
  }> = [
    {
      name: 'TransactionTable',
      render: (sortDir) =>
        renderWithMasking(
          <TransactionTable
            transactions={[]}
            tags={[]}
            {...selectionProps}
            onEdit={noop}
            onDelete={noop}
            sortDir={sortDir}
            onSortToggle={noop}
          />,
        ),
    },
    {
      name: 'CashflowTable',
      render: (sortDir) =>
        renderWithMasking(
          <CashflowTable
            cashflows={[]}
            tags={[]}
            {...selectionProps}
            onEdit={noop}
            onDelete={noop}
            sortDir={sortDir}
            onSortToggle={noop}
          />,
        ),
    },
    {
      name: 'FXConversionTable',
      render: (sortDir) =>
        renderWithMasking(
          <FXConversionTable
            fxConversions={[]}
            tags={[]}
            {...selectionProps}
            onEdit={noop}
            onDelete={noop}
            sortDir={sortDir}
            onSortToggle={noop}
          />,
        ),
    },
  ];

  for (const { name, render: renderTable } of cases) {
    it(`${name}: the always-sorted date th announces its direction`, () => {
      const { container } = renderTable('desc');
      const sorted = container.querySelectorAll('th[aria-sort]');
      expect(sorted).toHaveLength(1);
      expect(sorted[0]).toHaveAttribute('aria-sort', 'descending');
    });

    it(`${name}: flips to ascending with the direction`, () => {
      const { container } = renderTable('asc');
      expect(container.querySelector('th[aria-sort]')).toHaveAttribute(
        'aria-sort',
        'ascending',
      );
    });
  }
});
