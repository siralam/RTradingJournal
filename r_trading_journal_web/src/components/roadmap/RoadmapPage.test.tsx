import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoadmapPage } from './RoadmapPage';
import type { RoadmapItem } from '../../types';

const useRoadmap = vi.fn();
const language = { current: 'en' };

vi.mock('../../hooks', () => ({
  useRoadmap: () => useRoadmap() as unknown,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: language.current },
  }),
  // `roadmapText` imports FALLBACK_LANGUAGE from `src/i18n`, which calls
  // `i18n.use(initReactI18next)` at module load — so the mock has to provide
  // it, or the import chain throws before any test runs.
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const ITEMS: RoadmapItem[] = [
  {
    id: 'a',
    timeLabelEn: 'Q4 2026',
    timeLabelZhTw: '2026 第四季',
    titleEn: 'Multi-portfolio support',
    titleZhTw: '多組合支援',
    descriptionEn: 'First line\nSecond line',
    descriptionZhTw: null,
  },
  {
    id: 'b',
    timeLabelEn: null,
    timeLabelZhTw: null,
    titleEn: 'Someday item',
    titleZhTw: null,
    descriptionEn: 'No date on this one.',
    descriptionZhTw: null,
  },
];

function mockQuery(overrides: Record<string, unknown>) {
  useRoadmap.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    ...overrides,
  });
}

beforeEach(() => {
  language.current = 'en';
  useRoadmap.mockReset();
});

describe('RoadmapPage', () => {
  it('renders the items as an ordered list, in the order received', () => {
    mockQuery({ data: ITEMS });
    const { container } = render(<RoadmapPage />);

    // Array order IS the timeline order (API_CONTRACTS.md), and <ol> is what
    // communicates that to a screen reader.
    const list = container.querySelector('ol');
    expect(list).not.toBeNull();
    // Preflight sets `list-style: none`, which costs the list its role in
    // Safari/VoiceOver unless it is stated explicitly.
    expect(list?.getAttribute('role')).toBe('list');
    const titles = Array.from(list?.querySelectorAll('h2') ?? []).map(
      (node) => node.textContent,
    );
    expect(titles).toEqual(['Multi-portfolio support', 'Someday item']);
  });

  it('renders no time-label element at all for an undated entry', () => {
    mockQuery({ data: ITEMS });
    const { container } = render(<RoadmapPage />);

    // The label is emitted twice — one copy per breakpoint, the other hidden
    // by CSS — so the dated item accounts for exactly one of each. The
    // undated item must contribute NEITHER: not an empty element, and
    // certainly not a fabricated "TBD" (convention #14).
    expect(
      container.querySelectorAll('[data-testid="roadmap-time-desktop"]'),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="roadmap-time-mobile"]'),
    ).toHaveLength(1);
    expect(screen.queryByText('null')).toBeNull();
    expect(screen.queryByText('undefined')).toBeNull();
  });

  it('renders no paragraph at all for a title-only entry', () => {
    // Same rule as the undated entry above: absent renders NOTHING. An empty
    // <p> would still take its top margin and open a gap that reads like a
    // rendering bug, and any placeholder text would invent a body the entry
    // does not have (convention #14).
    mockQuery({
      data: [{ ...ITEMS[1], descriptionEn: null }] satisfies RoadmapItem[],
    });
    const { container } = render(<RoadmapPage />);

    // Scoped to the list: the page header carries its own <p> subtitle.
    const list = container.querySelector('ol');
    expect(list?.querySelectorAll('h2')).toHaveLength(1);
    expect(list?.querySelectorAll('p')).toHaveLength(0);
    expect(screen.queryByText('null')).toBeNull();
    expect(screen.queryByText('undefined')).toBeNull();
  });

  it('preserves line breaks without interpreting markup', () => {
    mockQuery({ data: ITEMS });
    render(<RoadmapPage />);

    const body = screen.getByText(/First line/);
    expect(body.className).toContain('whitespace-pre-wrap');
    // The wrap rule is load-bearing on mobile: one long unbroken token would
    // otherwise push the page into horizontal scroll.
    expect(body.className).toContain('break-words');
  });

  it('applies the zh-TW variant, falling back per field', () => {
    language.current = 'zh-TW';
    mockQuery({ data: ITEMS });
    render(<RoadmapPage />);

    expect(screen.getByText('多組合支援')).toBeDefined();
    // Two copies, one per breakpoint.
    expect(screen.getAllByText('2026 第四季')).toHaveLength(2);
    // descriptionZhTw is null on this item, so the English body shows rather
    // than a blank.
    expect(screen.getByText(/First line/)).toBeDefined();
  });

  it('shows the empty state when nothing is published', () => {
    mockQuery({ data: [] });
    const { container } = render(<RoadmapPage />);

    expect(screen.getByText('roadmap.emptyTitle')).toBeDefined();
    expect(container.querySelector('ol')).toBeNull();
    // Theme-token classes, not the hardcoded grey ones: the empty copy has to
    // stay readable on a dark card, which a light-mode screenshot cannot show.
    expect(screen.getByText('roadmap.emptyTitle').className).toContain(
      'ds-pstate-title',
    );
  });

  it('shows a skeleton while loading, not an empty timeline', () => {
    mockQuery({ isLoading: true });
    const { container } = render(<RoadmapPage />);

    expect(screen.queryByText('roadmap.emptyTitle')).toBeNull();
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(
      0,
    );
  });

  it('offers a working retry on error rather than a dead end', async () => {
    const refetch = vi.fn();
    mockQuery({ isError: true, error: new Error('boom'), refetch });
    const { container } = render(<RoadmapPage />);

    expect(screen.queryByText('roadmap.emptyTitle')).toBeNull();
    expect(container.querySelector('ol')).toBeNull();

    // Assert the button EXISTS and is wired: without this, deleting the
    // onRetry prop would leave the test green while the error screen became
    // the dead end it is meant not to be.
    const retry = screen.getByRole('button');
    await userEvent.click(retry);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps exactly one h1 for the document outline', () => {
    mockQuery({ data: ITEMS });
    const { container } = render(<RoadmapPage />);

    // Items are h2 under it — h3 would skip a level.
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelectorAll('h2')).toHaveLength(ITEMS.length);
  });
});
