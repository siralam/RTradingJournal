import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BrokerConnection } from '../../utils/api';

const mockGenerateKeyPair = vi.fn();
const mockTestConnection = vi.fn();
const mockUpsertConnection = vi.fn();
const mockDeleteConnection = vi.fn();
const mockDialogSuccess = vi.fn();
const mockShowDialog = vi.fn();

vi.mock('../../hooks', () => ({
  useGenerateFutuKeyPair: () => ({
    mutateAsync: mockGenerateKeyPair,
    isPending: false,
  }),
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
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it('generates Ed25519 key pair, copies public key, tests accounts, and saves selected accounts', async () => {
    const publicKeyPem =
      '-----BEGIN PUBLIC KEY-----\nPUB_TEST\n-----END PUBLIC KEY-----';
    const privateKeyPem =
      '-----BEGIN PRIVATE KEY-----\nPRIV_TEST\n-----END PRIVATE KEY-----';
    const appKey = 'TEST_FUTU_APP_KEY_12345';

    mockGenerateKeyPair.mockResolvedValue({ publicKeyPem, privateKeyPem });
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

    fireEvent.click(
      screen.getByRole('button', {
        name: 'brokerSync.futuDialog.generateKeyPair',
      }),
    );

    const pubTextarea = (await screen.findByLabelText(
      'brokerSync.futuDialog.publicKeyLabel',
    )) as HTMLTextAreaElement;
    expect(pubTextarea.value).toBe(publicKeyPem);
    expect(
      screen.getByText('brokerSync.futuDialog.generatedKeyReady'),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'brokerSync.futuDialog.copyPublicKey',
      }),
    );
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(publicKeyPem),
    );

    fireEvent.change(
      screen.getByLabelText('brokerSync.futuDialog.appKeyLabel'),
      {
        target: { value: appKey },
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
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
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
