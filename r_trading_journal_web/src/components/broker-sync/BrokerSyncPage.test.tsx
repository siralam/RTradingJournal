import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import type { BrokerConnection } from '../../utils/api';

const mockUseIbkrConnection = vi.fn();
const mockEmptyPagination = {
  page: 1,
  pageSize: 25,
  totalItems: 0,
  totalPages: 0,
};

vi.mock('../../hooks', () => ({
  queryKeys: {
    brokerSync: {
      connection: ['brokerSync', 'connection'],
      pendingAll: ['brokerSync', 'pending'],
      runsAll: ['brokerSync', 'runs'],
    },
    notifications: {
      all: ['notifications'],
    },
  },
  useIbkrConnection: () => mockUseIbkrConnection(),
  useBrokerLatestRun: () => ({ data: { data: [] }, isLoading: false }),
  useBrokerSyncRuns: () => ({
    data: { data: [], pagination: mockEmptyPagination },
    isLoading: false,
    isError: false,
    isFetching: false,
  }),
  useBrokerPendingItems: () => ({
    data: { data: [], pagination: mockEmptyPagination },
    isLoading: false,
    isError: false,
    isFetching: false,
  }),
  useTags: () => ({ data: [] }),
  useOpenPositions: () => ({ data: [] }),
  useClosedPositions: () => ({ data: { data: [] } }),
  useUserTimezone: () => 'UTC',
  useTriggerIbkrSync: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useApproveBrokerPendingItems: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useDismissBrokerPendingItems: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useRestoreBrokerPendingItem: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useUpsertIbkrConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTestIbkrConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteIbkrConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('../DialogProvider', () => ({
  useDialog: () => ({
    success: vi.fn(),
    error: vi.fn(),
    showDialog: vi.fn(),
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}));

import { EmptyState } from '../EmptyState';
import { BrokerSyncPage } from './BrokerSyncPage';
import { IbkrConnectionDialog } from './IbkrConnectionDialog';

function renderWithQueryClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

const disconnectedFixture: BrokerConnection = {
  connected: false,
  provider: 'IBKR',
  flexQueryId: null,
  reportTimezone: 'America/New_York',
  tokenLast4: null,
  autoSyncEnabled: false,
  lastSyncedAt: null,
  lastSyncCursorDate: null,
  lastSyncStatus: null,
  lastSyncErrorCode: null,
  createdAt: null,
  updatedAt: null,
};

const connectedFixture: BrokerConnection = {
  connected: true,
  provider: 'IBKR',
  flexQueryId: '123456',
  reportTimezone: 'America/New_York',
  tokenLast4: '9876',
  autoSyncEnabled: true,
  lastSyncedAt: null,
  lastSyncCursorDate: null,
  lastSyncStatus: 'OK',
  lastSyncErrorCode: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('EmptyState icon opacity', () => {
  it('uses element-level opacity-40 instead of text-fg-muted/40', () => {
    const { container } = render(
      <EmptyState icon={Inbox} title="Empty" description="Nothing here" />,
    );
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('class')).toContain('opacity-40');
    expect(svg?.getAttribute('class')).not.toContain('text-fg-muted/40');
  });
});

describe('BrokerSyncPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders broker picker with IBKR mark and opens connection dialog on click when disconnected', () => {
    mockUseIbkrConnection.mockReturnValue({
      data: { connected: false },
      isLoading: false,
      isError: false,
      error: null,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    const ibkrTile = screen.getByRole('button', {
      name: /brokerSync\.brokers\.ibkr\.name/,
    });
    expect(ibkrTile.querySelector('svg')).not.toBeNull();
    expect(
      screen.getByText('brokerSync.brokers.moreTitle'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('brokerSync.actions.connect'),
    ).not.toBeInTheDocument();

    fireEvent.click(ibkrTile);
    expect(
      screen.getByText('brokerSync.connectionDialog.title'),
    ).toBeInTheDocument();
  });

  it('renders connected IBKR card with brand mark, status pill, and per-broker actions', () => {
    mockUseIbkrConnection.mockReturnValue({
      data: connectedFixture,
      isLoading: false,
      isError: false,
      error: null,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    const connectedSection = screen.getByRole('region', {
      name: 'brokerSync.brokers.connectedTitle',
    });
    expect(connectedSection.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('brokerSync.status.ok')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'brokerSync.actions.syncNow' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'brokerSync.actions.importRange' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'brokerSync.actions.settings' }),
    ).toBeInTheDocument();
  });
});

describe('IbkrConnectionDialog setup checklist', () => {
  it('renders checklist before token input and expanded by default when disconnected', () => {
    render(
      <IbkrConnectionDialog
        open
        onOpenChange={vi.fn()}
        connection={disconnectedFixture}
      />,
    );

    const checklistToggle = screen.getByRole('button', {
      name: 'brokerSync.connectionDialog.checklistTitle',
    });
    const tokenInput = screen.getByLabelText(
      'brokerSync.connectionDialog.token',
    );
    expect(checklistToggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      checklistToggle.compareDocumentPosition(tokenInput) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('renders checklist collapsed by default when already connected', () => {
    render(
      <IbkrConnectionDialog
        open
        onOpenChange={vi.fn()}
        connection={connectedFixture}
      />,
    );

    const checklistToggle = screen.getByRole('button', {
      name: 'brokerSync.connectionDialog.checklistTitle',
    });
    expect(checklistToggle).toHaveAttribute('aria-expanded', 'false');
  });
});
