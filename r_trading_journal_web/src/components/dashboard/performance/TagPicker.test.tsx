import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TagPicker } from './TagPicker';
import type { Tag } from '../../../types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'en' },
  }),
}));

const TAGS: Tag[] = [
  { id: 't1', name: 'Growth', color: '#f00', createdAt: '2026-01-01' },
  { id: 't2', name: 'Value', color: '#0f0', createdAt: '2026-01-02' },
];

/** Stateful wrapper so a pick re-renders the picker with the new selection. */
function Harness({
  tags = TAGS,
  initial = null as string | null,
}: {
  tags?: Tag[];
  initial?: string | null;
}) {
  const [selected, setSelected] = useState<string | null>(initial);
  return <TagPicker tags={tags} selected={selected} onChange={setSelected} />;
}

const openPicker = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: /dashboard\.byTag/ }));
  return screen.getByRole('listbox');
};

describe('TagPicker keyboard accessibility', () => {
  it('renders only options inside the listbox (title outside, labelled via aria-labelledby)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const listbox = await openPicker(user);

    expect(within(listbox).queryByText('dashboard.tagPickTitle')).toBeNull();
    expect(listbox).toHaveAccessibleName('dashboard.tagPickTitle');
    // Whole-portfolio row + one option per tag.
    expect(within(listbox).getAllByRole('option')).toHaveLength(
      TAGS.length + 1,
    );
  });

  it('keeps the no-tags hint outside the listbox', async () => {
    const user = userEvent.setup();
    render(<Harness tags={[]} />);
    const listbox = await openPicker(user);

    expect(within(listbox).queryByText('dashboard.tagEmpty')).toBeNull();
    expect(screen.getByText('dashboard.tagEmpty')).toBeInTheDocument();
    expect(within(listbox).getAllByRole('option')).toHaveLength(1);
  });

  it('opens focused on the selected tag and arrows across rows', async () => {
    const user = userEvent.setup();
    render(<Harness initial="t2" />);
    await openPicker(user);
    const options = screen.getAllByRole('option');

    // t2 sits at index 2 (0 = whole portfolio).
    expect(options[2]).toHaveFocus();
    expect(options[2]).toHaveAttribute('tabindex', '0');

    await user.keyboard('{Home}');
    expect(options[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(options[1]).toHaveFocus();
  });

  it('Enter picks a tag, closes the popover, and refocuses the trigger', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openPicker(user);

    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.queryByRole('listbox')).toBeNull();
    const trig = screen.getByRole('button', { name: /dashboard\.byTag/ });
    expect(trig).toHaveFocus();
    // Trigger now shows the picked tag's name.
    expect(trig).toHaveTextContent('Growth');
  });

  it('Escape closes without picking and refocuses the trigger', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openPicker(user);

    await user.keyboard('{ArrowDown}{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    const trig = screen.getByRole('button', { name: /dashboard\.byTag/ });
    expect(trig).toHaveFocus();
    expect(trig).toHaveTextContent('dashboard.tagAll');
  });
});
