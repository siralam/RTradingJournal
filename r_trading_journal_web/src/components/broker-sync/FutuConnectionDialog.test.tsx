import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError, type BrokerConnection } from '../../utils/api';

const mockTestConnection = vi.fn();
const mockUpsertConnection = vi.fn();
const mockDeleteConnection = vi.fn();
const mockDialogSuccess = vi.fn();
const mockShowDialog = vi.fn();

vi.mock('../../hooks', () => ({
  useTestFutuConnection: () => ({
    mutateAsync: mockTestConnection,
    isPending: false,
  }),
  useUpsertFutuConnection: () => ({
    mutateAsync: mockUpsertConnection,
    isPending: false,
  }),
  useDeleteFutuConnection: () => ({
    mutateAsync: mockDeleteConnection,
    isPending: false,
  }),
}));

vi.mock('../DialogProvider', () => ({
  useDialog: () => ({
    success: mockDialogSuccess,
    error: vi.fn(),
    showDialog: mockShowDialog,
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}));

import { FutuConnectionDialog } from './FutuConnectionDialog';

const disconnectedFutu: BrokerConnection = {
  connected: false,
  provider: 'FUTU',
  tokenLast4: null,
  flexQueryId: null,
  reportTimezone: 'Asia/Hong_Kong',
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

const connectedFutu: BrokerConnection = {
  connected: true,
  provider: 'FUTU',
  tokenLast4: '9988',
  flexQueryId: null,
  reportTimezone: 'Asia/Hong_Kong',
  autoSyncEnabled: true,
  autoApproveEnabled: false,
  lastSyncedAt: null,
  lastSyncCursorDate: null,
  lastSyncStatus: 'OK',
  lastSyncErrorCode: null,
  providerConfig: {
    publicKeyPem: '-----BEGIN PUBLIC KEY-----\nSAVED\n-----END PUBLIC KEY-----',
    authorizedAccounts: [
      {
        accountId: '281756455988247916',
        displayName: 'HK Securities',
        securityFirm: 'FUTU_HK',
        enableMarkets: [1, 2],
        accType: 'MARGIN',
        isCrypto: false,
      },
      {
        accountId: '281756455988247917',
        displayName: 'Crypto Spot',
        securityFirm: 'FUTU_HK',
        enableMarkets: [7],
        accType: 'CASH',
        isCrypto: true,
      },
    ],
    selectedAccountIds: ['281756455988247916'],
    defaultCashLogCurrency: 'HKD',
  },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('FutuConnectionDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pastes AppKey ID and private key, tests accounts, and saves selected accounts', async () => {
    const privateKeyPem =
      '-----BEGIN PRIVATE KEY-----\nPRIV_TEST\n-----END PRIVATE KEY-----';
    const appKey = 'TEST_FUTU_APP_KEY_12345';

    mockTestConnection.mockResolvedValue({
      ok: true,
      accounts: connectedFutu.providerConfig!.authorizedAccounts,
    });
    mockUpsertConnection.mockResolvedValue(connectedFutu);

    const onOpenChange = vi.fn();
    render(
      <FutuConnectionDialog
        open
        onOpenChange={onOpenChange}
        connection={disconnectedFutu}
      />,
    );

    const checklistToggle = screen.getByRole('button', {
      name: 'brokerSync.futuDialog.checklistTitle',
    });
    expect(checklistToggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.change(
      screen.getByLabelText('brokerSync.futuDialog.appKeyLabel'),
      {
        target: { value: appKey },
      },
    );
    fireEvent.change(
      screen.getByLabelText('brokerSync.futuDialog.privateKeyLabel'),
      {
        target: { value: privateKeyPem },
      },
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.testConnection' }),
    );
    await waitFor(() => expect(mockTestConnection).toHaveBeenCalledTimes(1));
    expect(mockTestConnection).toHaveBeenCalledWith({
      appKey,
      privateKeyPem,
    });

    expect(await screen.findByText('HK Securities')).toBeInTheDocument();
    expect(screen.getByText('Crypto Spot')).toBeInTheDocument();

    // Uncheck the Crypto Spot account before saving.
    const cryptoCheckbox = document.getElementById(
      'futu-acc-281756455988247917',
    ) as HTMLButtonElement;
    fireEvent.click(cryptoCheckbox);

    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await waitFor(() => expect(mockUpsertConnection).toHaveBeenCalledTimes(1));
    expect(mockUpsertConnection).toHaveBeenCalledWith({
      appKey,
      privateKeyPem,
      selectedAccountIds: ['281756455988247916'],
      defaultCashLogCurrency: 'HKD',
      reportTimezone: 'Asia/Hong_Kong',
      autoSyncEnabled: true,
      autoApproveEnabled: false,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('uses the Futu-specific error message on TOKEN_EXPIRED during test connection', async () => {
    mockTestConnection.mockRejectedValue(
      new ApiError(422, 'Rejected', { errorCode: 'TOKEN_EXPIRED' }),
    );

    render(
      <FutuConnectionDialog
        open
        onOpenChange={vi.fn()}
        connection={connectedFutu}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.testConnection' }),
    );
    await waitFor(() => expect(mockTestConnection).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText('brokerSync.futuDialog.testFailed'),
    ).toBeInTheDocument();
    // Ensure provider-aware helper resolves to FUTU_TOKEN_EXPIRED rather than generic/IBKR.
    const { resolveBrokerSyncErrorMessage } =
      await import('./brokerSyncFormat');
    const keySpy = vi.fn((k: string) => k);
    expect(
      resolveBrokerSyncErrorMessage(
        new ApiError(422, 'Rejected', { errorCode: 'TOKEN_EXPIRED' }),
        keySpy as never,
        'FUTU',
      ),
    ).toBe('brokerSync.errors.FUTU_TOKEN_EXPIRED');
    expect(
      resolveBrokerSyncErrorMessage(
        new ApiError(422, 'Rejected', { errorCode: 'TOKEN_EXPIRED' }),
        keySpy as never,
        'IBKR',
      ),
    ).toBe('brokerSync.errors.IBKR_TOKEN_EXPIRED');
  });

  it('collapses checklist when connected and confirms before disconnecting', async () => {
    mockShowDialog.mockResolvedValue(true);
    mockDeleteConnection.mockResolvedValue(undefined);
    const onOpenChange = vi.fn();

    render(
      <FutuConnectionDialog
        open
        onOpenChange={onOpenChange}
        connection={connectedFutu}
      />,
    );

    expect(
      screen.getByRole('button', {
        name: 'brokerSync.futuDialog.checklistTitle',
      }),
    ).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.disconnect' }),
    );
    await waitFor(() => expect(mockShowDialog).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockDeleteConnection).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
