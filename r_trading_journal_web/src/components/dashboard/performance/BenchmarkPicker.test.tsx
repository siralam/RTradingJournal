import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { BenchmarkPicker } from './BenchmarkPicker';
import { BENCHMARK_CATALOG, MAX_BENCHMARKS } from './benchmarkCatalog';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'en' },
  }),
}));

/** Stateful wrapper so selection toggles actually re-render the picker. */
function Harness({ initial = [] as string[] }) {
  const [selected, setSelected] = useState<string[]>(initial);
  return <BenchmarkPicker selected={selected} onChange={setSelected} />;
}

const openPicker = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: /dashboard\.compare/ }));
  return screen.getByRole('listbox');
};

describe('BenchmarkPicker keyboard accessibility', () => {
  it('renders only options inside the listbox (title/counter/footer outside)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const listbox = await openPicker(user);

    expect(within(listbox).queryByText('dashboard.compareAgainst')).toBeNull();
    expect(within(listbox).queryByText('dashboard.pickUpTo')).toBeNull();
    // Accessible name still comes from the title via aria-labelledby.
    expect(listbox).toHaveAccessibleName('dashboard.compareAgainst');
    expect(within(listbox).getAllByRole('option')).toHaveLength(
      BENCHMARK_CATALOG.length,
    );
  });

  it('moves roving focus into the list on open and arrows through options', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openPicker(user);
    const options = screen.getAllByRole('option');

    expect(options[0]).toHaveFocus();
    expect(options[0]).toHaveAttribute('tabindex', '0');
    expect(options[1]).toHaveAttribute('tabindex', '-1');

    await user.keyboard('{ArrowDown}');
    expect(options[1]).toHaveFocus();
    expect(options[1]).toHaveAttribute('tabindex', '0');
    expect(options[0]).toHaveAttribute('tabindex', '-1');

    await user.keyboard('{ArrowUp}');
    expect(options[0]).toHaveFocus();

    // Edges clamp — no wrap.
    await user.keyboard('{ArrowUp}');
    expect(options[0]).toHaveFocus();
    await user.keyboard('{End}');
    expect(options[options.length - 1]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(options[options.length - 1]).toHaveFocus();
    await user.keyboard('{Home}');
    expect(options[0]).toHaveFocus();
  });

  it('toggles selection with Enter and Space, popover stays open', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openPicker(user);
    const options = screen.getAllByRole('option');

    await user.keyboard('{Enter}');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard(' ');
    expect(options[0]).toHaveAttribute('aria-selected', 'false');
  });

  it('opens with roving focus on the first selected option', async () => {
    const user = userEvent.setup();
    render(<Harness initial={[BENCHMARK_CATALOG[2].symbol]} />);
    await openPicker(user);
    expect(screen.getAllByRole('option')[2]).toHaveFocus();
  });

  it('skips disabled (at-cap) options when arrowing', async () => {
    const user = userEvent.setup();
    // First MAX_BENCHMARKS symbols selected → everything else disabled.
    render(
      <Harness
        initial={BENCHMARK_CATALOG.slice(0, MAX_BENCHMARKS).map(
          (e) => e.symbol,
        )}
      />,
    );
    await openPicker(user);
    const options = screen.getAllByRole('option');

    expect(options[MAX_BENCHMARKS]).toHaveAttribute('aria-disabled', 'true');
    // From the last selected option, ArrowDown finds no enabled option below.
    await user.keyboard('{End}');
    expect(options[MAX_BENCHMARKS - 1]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(options[MAX_BENCHMARKS - 1]).toHaveFocus();
  });

  it('keeps focus where the user is when a toggle moves the initial index (was-open guard)', async () => {
    const user = userEvent.setup();
    render(<Harness initial={[BENCHMARK_CATALOG[0].symbol]} />);
    await openPicker(user);
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveFocus();

    // Select #1 — initialIndex (first selected) is still 0.
    await user.keyboard('{ArrowDown}{Enter}');
    expect(options[1]).toHaveFocus();

    // Deselect #0 — initialIndex becomes 1, but focus must stay on #0 where
    // the user is, not jump to the new initial option.
    await user.keyboard('{Home}{Enter}');
    expect(options[0]).toHaveFocus();
  });

  it('tabbing out of the popover closes it', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Harness />
        <button type="button">after</button>
      </>,
    );
    await openPicker(user);
    expect(screen.getAllByRole('option')[0]).toHaveFocus();

    // Only the roving option is tabbable inside (Clear is disabled at 0
    // picks), so Tab lands outside → the popover must not stay floating.
    await user.tab();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('Escape closes the popover and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openPicker(user);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(
      screen.getByRole('button', { name: /dashboard\.compare/ }),
    ).toHaveFocus();
  });
});
