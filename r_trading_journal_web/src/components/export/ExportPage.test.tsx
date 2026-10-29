import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../../utils/api';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) =>
      o ? `${k} ${JSON.stringify(o)}` : k,
    i18n: { language: 'en' },
  }),
}));

const state = {
  timezone: 'Asia/Hong_Kong' as string | null,
  settingsError: false,
};
vi.mock('../../hooks', () => ({
  useUserSettings: () => ({
    data: state.timezone === null ? undefined : { timezone: state.timezone },
    isError: state.settingsError,
  }),
}));

const buildExport = vi.fn();
const saveFile = vi.fn();
vi.mock('./exportDownload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./exportDownload')>()),
  buildExport: (...args: unknown[]) => buildExport(...args),
  saveFile: (...args: unknown[]) => saveFile(...args),
}));

import { ExportPage } from './ExportPage';

const exportButton = () =>
  screen.getByRole('button', { name: /export\.(export|tryAgain)/ });

beforeEach(() => {
  state.timezone = 'Asia/Hong_Kong';
  state.settingsError = false;
  buildExport.mockReset();
  saveFile.mockReset();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-26T09:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('ExportPage', () => {
  it('starts with everything picked: 3 files + performance → one ZIP', () => {
    render(<ExportPage />);
    expect(
      screen.getByText('r_trading_journal_export_20261026.zip'),
    ).toBeTruthy();
    expect(screen.getByText('export.fileCount {"count":4}')).toBeTruthy();
    expect(screen.getByText('export.hintTxAll')).toBeTruthy();
    expect(screen.getByText('export.hintPerfAll')).toBeTruthy();
    expect((exportButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it('merges the record kinds into one file when asked', () => {
    render(<ExportPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'export.filesMerge' }));
    expect(screen.getByText('export.fileCount {"count":2}')).toBeTruthy();
  });

  it('names the single CSV when only one file is left', () => {
    render(<ExportPage />);
    fireEvent.click(screen.getByLabelText('export.txTitle'));
    expect(
      screen.getByText('r_trading_journal_performance_history_20261026.csv'),
    ).toBeTruthy();
  });

  it('asks for at least one type and blocks the export', () => {
    render(<ExportPage />);
    for (const key of [
      'export.typeTransactions',
      'export.typeCashflows',
      'export.typeFxConversions',
    ]) {
      fireEvent.click(screen.getByLabelText(key));
    }
    expect(screen.getByText('export.typesRequired')).toBeTruthy();
    expect((exportButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('cannot export, and shows no dates, until the time zone has loaded', () => {
    state.timezone = null;
    render(<ExportPage />);
    expect((exportButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText('export.hintTxAll')).toBeNull();
    expect(screen.getByText('common.loading')).toBeTruthy();
  });

  it('builds the export, saves it, and says the download started', async () => {
    const blob = new Blob(['x']);
    buildExport.mockResolvedValue({ name: 'out.zip', blob });
    render(<ExportPage />);
    fireEvent.click(exportButton());
    await waitFor(() => expect(saveFile).toHaveBeenCalledWith(blob, 'out.zip'));
    expect(buildExport.mock.calls[0][1]).toBe('20261026');
    expect(buildExport.mock.calls[0][0]).toHaveLength(4);
    expect(
      await screen.findByText('export.statusDone {"name":"out.zip"}'),
    ).toBeTruthy();
  });

  it('offers a retry after a failure, and names a rate limit', async () => {
    buildExport.mockRejectedValueOnce(new ApiError(500, 'boom'));
    render(<ExportPage />);
    fireEvent.click(exportButton());
    expect(await screen.findByText('export.statusFailed')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /export\.tryAgain/ }),
    ).toBeTruthy();

    buildExport.mockRejectedValueOnce(new ApiError(429, 'Too Many Requests'));
    fireEvent.click(exportButton());
    expect(await screen.findByText('export.statusRateLimited')).toBeTruthy();
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('says so when the settings fail to load, instead of loading forever', () => {
    state.timezone = null;
    state.settingsError = true;
    render(<ExportPage />);
    expect(screen.getByText('export.settingsFailed')).toBeTruthy();
    expect((exportButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('a section that is off adds no file and does not block the other', () => {
    render(<ExportPage />);
    for (const key of [
      'export.typeTransactions',
      'export.typeCashflows',
      'export.typeFxConversions',
    ]) {
      fireEvent.click(screen.getByLabelText(key));
    }
    // No type picked: nothing can be exported, and no file is named.
    expect(screen.getByText('export.fixSelection')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'export.txTitle' }));
    expect(
      screen.getByText('r_trading_journal_performance_history_20261026.csv'),
    ).toBeTruthy();
    expect((exportButton() as HTMLButtonElement).disabled).toBe(false);
    // The switched-off section's fields are out of reach.
    expect(
      screen.getByLabelText('export.typeCashflows').closest('[inert]'),
    ).not.toBeNull();
  });

  it('does not offer a retry when the server rejects the request (400)', async () => {
    buildExport.mockRejectedValueOnce(new ApiError(400, 'Bad Request'));
    render(<ExportPage />);
    fireEvent.click(exportButton());
    expect(await screen.findByText('export.statusRejected')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /export\.tryAgain/ }),
    ).toBeNull();
  });

  it('keeps the button focusable while preparing, and ignores more clicks', async () => {
    let finish: (v: { name: string; blob: Blob }) => void = () => {};
    buildExport.mockReturnValue(new Promise((r) => (finish = r)));
    render(<ExportPage />);
    const button = screen.getByRole('button', { name: /export\.export/ });
    fireEvent.click(button);
    const busy = await screen.findByRole('button', {
      name: /export\.preparing/,
    });
    expect((busy as HTMLButtonElement).disabled).toBe(false);
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busy);
    expect(buildExport).toHaveBeenCalledTimes(1);
    finish({ name: 'a.csv', blob: new Blob(['x']) });
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
  });
});
