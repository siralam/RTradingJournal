import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import type { BrokerConnection, BrokerSyncRun } from '../../utils/api';

const mockUseBrokerConnections = vi.fn();
const mockUseBrokerSyncRuns = vi.fn();
const mockUpsertIbkrConnection = vi.fn();
const mockUpsertFutuConnection = vi.fn();
const mockTriggerIbkrSync = vi.fn();
const mockTriggerFutuSync = vi.fn();
const mockTriggerBrokerSync = vi.fn();
const mockDialogSuccess = vi.fn();
const mockDialogError = vi.fn();
const mockEmptyPagination = {
  page: 1,
  pageSize: 25,
  totalItems: 0,
  totalPages: 0,
};

vi.mock('../../hooks', () => ({
  queryKeys: {
    brokerSync: {
      connections: ['brokerSync', 'connections'],
      connection: ['brokerSync', 'connection'],
      pendingAll: ['brokerSync', 'pending'],
      runsAll: ['brokerSync', 'runs'],
    },
    notifications: {
      all: ['notifications'],
    },
    positions: {
      all: ['positions'],
    },
    transactions: {
      all: ['transactions'],
    },
    cashflows: {
      all: ['cashflows'],
    },
    fxConversions: {
      all: ['fxConversions'],
    },
    batchPrices: {
      all: ['batchPrices'],
    },
    portfolio: {
      metrics: ['portfolio', 'metrics'],
    },
  },
  useBrokerConnections: () => mockUseBrokerConnections(),
  useBrokerSyncRuns: (query: unknown) => mockUseBrokerSyncRuns(query),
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
  useTriggerIbkrSync: () => ({
    mutateAsync: mockTriggerIbkrSync,
    isPending: false,
  }),
  useTriggerFutuSync: () => ({
    mutateAsync: mockTriggerFutuSync,
    isPending: false,
  }),
  useTriggerBrokerSync: () => ({
    mutateAsync: mockTriggerBrokerSync,
    isPending: false,
  }),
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
  useUpsertIbkrConnection: () => ({
    mutateAsync: mockUpsertIbkrConnection,
    isPending: false,
  }),
  useTestIbkrConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteIbkrConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useGenerateFutuKeyPair: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpsertFutuConnection: () => ({
    mutateAsync: mockUpsertFutuConnection,
    isPending: false,
  }),
  useTestFutuConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteFutuConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('../DialogProvider', () => ({
  useDialog: () => ({
    success: mockDialogSuccess,
    error: mockDialogError,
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

const disconnectedIbkrFixture: BrokerConnection = {
  connected: false,
  provider: 'IBKR',
  flexQueryId: null,
  reportTimezone: 'America/New_York',
  tokenLast4: null,
  autoSyncEnabled: false,
  autoApproveEnabled: false,
  lastSyncedAt: null,
  lastSyncCursorDate: null,
  lastSyncStatus: null,
  lastSyncErrorCode: null,
  providerConfig: null,
  createdAt: null,
  updatedAt: null,
};

const disconnectedFutuFixture: BrokerConnection = {
  connected: false,
  provider: 'FUTU',
  flexQueryId: null,
  reportTimezone: 'Asia/Hong_Kong',
  tokenLast4: null,
  autoSyncEnabled: false,
  autoApproveEnabled: false,
  lastSyncedAt: null,
  lastSyncCursorDate: null,
  lastSyncStatus: null,
  lastSyncErrorCode: null,
  providerConfig: null,
  createdAt: null,
  updatedAt: null,
};

const connectedIbkrFixture: BrokerConnection = {
  connected: true,
  provider: 'IBKR',
  flexQueryId: '123456',
  reportTimezone: 'America/New_York',
  tokenLast4: '9876',
  autoSyncEnabled: true,
  autoApproveEnabled: false,
  lastSyncedAt: null,
  lastSyncCursorDate: null,
  lastSyncStatus: 'OK',
  lastSyncErrorCode: null,
  providerConfig: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const connectedFutuFixture: BrokerConnection = {
  connected: true,
  provider: 'FUTU',
  flexQueryId: null,
  reportTimezone: 'Asia/Hong_Kong',
  tokenLast4: '4321',
  autoSyncEnabled: true,
  autoApproveEnabled: false,
  lastSyncedAt: null,
  lastSyncCursorDate: null,
  lastSyncStatus: 'OK',
  lastSyncErrorCode: null,
  providerConfig: {
    publicKeyPem: '-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----',
    authorizedAccounts: [
      {
        accountId: '281756455988247916',
        displayName: 'HK Margin',
        securityFirm: 'FUTU_HK',
        enableMarkets: [1, 2],
        accType: 'MARGIN',
        isCrypto: false,
      },
    ],
    selectedAccountIds: ['281756455988247916'],
    defaultCashLogCurrency: 'HKD',
  },
  createdAt: '2026-12-02T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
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
    mockUseBrokerSyncRuns.mockReturnValue({
      data: { data: [], pagination: mockEmptyPagination },
      isLoading: false,
      isError: false,
      isFetching: false,
    });
  });

  it('renders broker picker with IBKR and Futu marks when disconnected', () => {
    mockUseBrokerConnections.mockReturnValue({
      data: [disconnectedIbkrFixture, disconnectedFutuFixture],
      isLoading: false,
      isError: false,
      error: null,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    const ibkrTile = screen.getByRole('button', {
      name: /brokerSync\.brokers\.ibkr\.name/,
    });
    const futuTile = screen.getByRole('button', {
      name: /brokerSync\.brokers\.futu\.name/,
    });
    expect(ibkrTile.querySelector('svg')).not.toBeNull();
    expect(futuTile.querySelector('svg')).not.toBeNull();
    expect(
      screen.getByText('brokerSync.brokers.moreTitle'),
    ).toBeInTheDocument();

    fireEvent.click(ibkrTile);
    expect(
      screen.getByText('brokerSync.connectionDialog.title'),
    ).toBeInTheDocument();
  });

  it('opens Futu dialog from Add another broker section when only IBKR is connected', () => {
    mockUseBrokerConnections.mockReturnValue({
      data: [connectedIbkrFixture, disconnectedFutuFixture],
      isLoading: false,
      isError: false,
      error: null,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    const connectedSection = screen.getByRole('region', {
      name: 'brokerSync.brokers.connectedTitle',
    });
    expect(connectedSection.querySelector('svg')).not.toBeNull();
    expect(
      screen.getByText('brokerSync.brokers.addAnotherTitle'),
    ).toBeInTheDocument();

    const futuTile = screen.getByRole('button', {
      name: /brokerSync\.brokers\.futu\.name/,
    });
    fireEvent.click(futuTile);
    expect(screen.getByText('brokerSync.futuDialog.title')).toBeInTheDocument();
  });

  it('renders both connected broker cards, provider filters, and running banner', () => {
    const runningFutuRun: BrokerSyncRun = {
      id: 'run-futu-1',
      connectionId: 'conn-futu',
      provider: 'FUTU',
      trigger: 'MANUAL',
      fromDate: '2026-12-01',
      toDate: '2026-12-23',
      status: 'RUNNING',
      stagedCount: null,
      autoApprovedCount: null,
      duplicateCount: null,
      unsupportedCount: null,
      unsupportedBreakdown: null,
      errorCode: null,
      errorDetail: null,
      createdAt: '2026-12-23T12:00:00.000Z',
      finishedAt: null,
    };

    mockUseBrokerConnections.mockReturnValue({
      data: [connectedIbkrFixture, connectedFutuFixture],
      isLoading: false,
      isError: false,
      error: null,
    });
    mockUseBrokerSyncRuns.mockReturnValue({
      data: {
        data: [runningFutuRun],
        pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
      },
      isLoading: false,
      isError: false,
      isFetching: false,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    expect(
      screen.getAllByRole('button', {
        name: /brokerSync\.actions\.(syncNow|syncing)/,
      }),
    ).toHaveLength(2);
    expect(
      screen.getByText('brokerSync.status.runningBanner'),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText('brokerSync.filters.providerLabel'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('brokerSync.brokers.addAnotherTitle'),
    ).not.toBeInTheDocument();
  });

  it('hides the page title visually on desktop while keeping it for mobile and sr-only', () => {
    mockUseBrokerConnections.mockReturnValue({
      data: [connectedIbkrFixture, disconnectedFutuFixture],
      isLoading: false,
      isError: false,
      error: null,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    const heading = screen.getByRole('heading', { name: 'brokerSync.title' });
    expect(heading.parentElement?.className).toContain('md:sr-only');
  });

  it('toggles autoApproveEnabled optimistically without showing a success dialog', async () => {
    let resolveSave!: (value: BrokerConnection) => void;
    mockUpsertIbkrConnection.mockReturnValue(
      new Promise<BrokerConnection>((resolve) => {
        resolveSave = resolve;
      }),
    );
    mockUseBrokerConnections.mockReturnValue({
      data: [connectedIbkrFixture, disconnectedFutuFixture],
      isLoading: false,
      isError: false,
      error: null,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    const autoApproveSwitch = screen.getByRole('switch', {
      name: 'brokerSync.status.autoApproveLabel',
    });
    expect(autoApproveSwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(autoApproveSwitch);
    expect(autoApproveSwitch).toHaveAttribute('aria-checked', 'true');
    expect(mockUpsertIbkrConnection).toHaveBeenCalledWith({
      flexQueryId: '123456',
      reportTimezone: 'America/New_York',
      autoSyncEnabled: true,
      autoApproveEnabled: true,
    });

    resolveSave({
      ...connectedIbkrFixture,
      autoApproveEnabled: true,
    });
    await waitFor(() => expect(autoApproveSwitch).not.toBeDisabled());
    expect(mockDialogSuccess).not.toHaveBeenCalled();
    expect(mockDialogError).not.toHaveBeenCalled();
  });

  it('reverts optimistic autoApproveEnabled and shows error dialog on failure', async () => {
    mockUpsertIbkrConnection.mockRejectedValue(new Error('Network error'));
    mockUseBrokerConnections.mockReturnValue({
      data: [connectedIbkrFixture, disconnectedFutuFixture],
      isLoading: false,
      isError: false,
      error: null,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    const autoApproveSwitch = screen.getByRole('switch', {
      name: 'brokerSync.status.autoApproveLabel',
    });
    expect(autoApproveSwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(autoApproveSwitch);
    expect(autoApproveSwitch).toHaveAttribute('aria-checked', 'true');

    await waitFor(() => expect(mockDialogError).toHaveBeenCalledTimes(1));
    expect(autoApproveSwitch).toHaveAttribute('aria-checked', 'false');
    expect(mockDialogSuccess).not.toHaveBeenCalled();
  });

  it('opens initial sync dialog defaulted to max history when clicking Sync now on a never-synced broker', async () => {
    mockTriggerBrokerSync.mockResolvedValue({ id: 'run-first' });
    mockUseBrokerConnections.mockReturnValue({
      data: [connectedIbkrFixture, disconnectedFutuFixture],
      isLoading: false,
      isError: false,
      error: null,
    });

    const now = new Date();
    const expectedFrom = new Date(
      Date.UTC(now.getUTCFullYear() - 5, now.getUTCMonth(), now.getUTCDate()),
    )
      .toISOString()
      .slice(0, 10);

    renderWithQueryClient(<BrokerSyncPage />);

    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.syncNow' }),
    );
    expect(
      screen.getByText('brokerSync.firstSyncDialog.title'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('brokerSync.bulkSyncDialog.ibkrEodNote'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'brokerSync.bulkSyncDialog.preset7d',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'brokerSync.bulkSyncDialog.presetMax',
      }),
    ).toBeInTheDocument();
    expect(mockTriggerIbkrSync).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.firstSyncDialog.submit' }),
    );
    await waitFor(() =>
      expect(mockTriggerBrokerSync).toHaveBeenCalledWith(
        expect.objectContaining({ fromDate: expectedFrom }),
      ),
    );
  });

  it('triggers incremental sync directly when clicking Sync now on a previously synced broker', async () => {
    mockTriggerIbkrSync.mockResolvedValue({ id: 'run-inc' });
    mockUseBrokerConnections.mockReturnValue({
      data: [
        {
          ...connectedIbkrFixture,
          lastSyncCursorDate: '2026-12-20',
          lastSyncedAt: '2026-12-21T06:15:00.000Z',
        },
        disconnectedFutuFixture,
      ],
      isLoading: false,
      isError: false,
      error: null,
    });

    renderWithQueryClient(<BrokerSyncPage />);

    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.syncNow' }),
    );
    await waitFor(() => expect(mockTriggerIbkrSync).toHaveBeenCalledWith({}));
    expect(
      screen.queryByText('brokerSync.firstSyncDialog.title'),
    ).not.toBeInTheDocument();
  });

  it('displays sanitized errorDetail beneath the error code in sync history', async () => {
    const user = userEvent.setup();
    const failedRun: BrokerSyncRun = {
      id: 'run-fail-1',
      connectionId: 'conn-ibkr',
      provider: 'IBKR',
      trigger: 'MANUAL',
      fromDate: '2026-11-23',
      toDate: '2026-12-23',
      status: 'FAILED',
      stagedCount: null,
      autoApprovedCount: null,
      duplicateCount: null,
      unsupportedCount: null,
      unsupportedBreakdown: null,
      errorCode: 'STATEMENT_NOT_AVAILABLE',
      errorDetail: 'IBKR error 1003: Statement is not available.',
      createdAt: '2026-12-23T14:31:58.000Z',
      finishedAt: '2026-12-23T14:31:59.000Z',
    };
    mockUseBrokerConnections.mockReturnValue({
      data: [connectedIbkrFixture, disconnectedFutuFixture],
      isLoading: false,
      isError: false,
      error: null,
    });
    mockUseBrokerSyncRuns.mockReturnValue({
      data: {
        data: [failedRun],
        pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
      },
      isLoading: false,
      isError: false,
      isFetching: false,
    });

    renderWithQueryClient(<BrokerSyncPage />);
    await user.click(
      screen.getByRole('tab', { name: 'brokerSync.tabs.history' }),
    );
    expect(
      screen.getAllByText('IBKR error 1003: Statement is not available.')
        .length,
    ).toBeGreaterThanOrEqual(1);
  });
});

describe('IbkrConnectionDialog setup checklist', () => {
  it('renders checklist before token input and expanded by default when disconnected', () => {
    render(
      <IbkrConnectionDialog
        open
        onOpenChange={vi.fn()}
        connection={disconnectedIbkrFixture}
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
        connection={connectedIbkrFixture}
      />,
    );

    const checklistToggle = screen.getByRole('button', {
      name: 'brokerSync.connectionDialog.checklistTitle',
    });
    expect(checklistToggle).toHaveAttribute('aria-expanded', 'false');
  });
});
