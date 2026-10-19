import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  batchAddMockTransactions,
  batchAddMockCashflows,
  batchAddMockFXConversions,
  batchAddMockPositions,
} from '../utils/mockData';
import {
  addTransaction,
  addCashflow,
  addFXConversion,
  createPosition,
  createNotification,
  nukeAllPositions,
} from '../utils/api';
import { useDialog } from './DialogProvider';
import { useTags, queryKeys } from '../hooks';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './ds-primitives/card';
import { Button } from './ds-primitives/button';
import { Input } from './ds-primitives/input';
import { TagSelector } from './TagSelector';
import { Bell, Code, Database, Tag as TagIcon, Trash2 } from 'lucide-react';

function TagSelectorPlayground() {
  const { t } = useTranslation();
  const tagsQuery = useTags(true);
  const tags = tagsQuery.data ?? [];
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const STATES = [
    { label: t('tags.playgroundEmpty'), ids: [] },
    { label: t('tags.playgroundFew'), ids: tags.slice(0, 2).map((t) => t.id) },
    {
      label: t('tags.playgroundOverflow'),
      ids: tags.slice(0, 7).map((t) => t.id),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg border border-yellow-200 p-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-yellow-700 mb-3">
          {t('tags.playgroundLive')}
        </div>
        <TagSelector
          value={selectedIds}
          options={tags}
          onChange={setSelectedIds}
        />
        <div className="flex items-center gap-2 mt-3 pt-3 border-t border-yellow-100">
          {STATES.map((s) => (
            <button
              key={s.label}
              type="button"
              className="text-xs text-yellow-700 hover:text-yellow-900 hover:underline"
              onClick={() => setSelectedIds(s.ids)}
            >
              {s.label}
            </button>
          ))}
          <button
            type="button"
            className="text-xs text-yellow-700 hover:text-yellow-900 hover:underline ml-auto"
            onClick={() => setSelectedIds([])}
          >
            {t('tags.playgroundClear')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-lg border border-yellow-200 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-yellow-600 mb-2">
            {t('tags.playgroundEmpty')}
          </div>
          <TagSelector value={[]} options={tags} onChange={() => undefined} />
        </div>
        <div className="bg-white rounded-lg border border-yellow-200 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-yellow-600 mb-2">
            {t('tags.playgroundFew')}
          </div>
          <TagSelector
            value={tags.slice(0, 2).map((t) => t.id)}
            options={tags}
            onChange={() => undefined}
          />
        </div>
        <div className="bg-white rounded-lg border border-yellow-200 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-yellow-600 mb-2">
            {t('tags.playgroundOverflow')}
          </div>
          <TagSelector
            value={tags.slice(0, 7).map((t) => t.id)}
            options={tags}
            onChange={() => undefined}
          />
        </div>
      </div>
    </div>
  );
}

// Fires a notification to the signed-in user via the dev-only
// POST /notifications endpoint, to exercise the header bell end-to-end.
function NotificationFireWidget() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSend = async () => {
    const trimmedBody = body.trim();
    if (!trimmedBody) return;
    setIsSending(true);
    setSent(false);
    try {
      await createNotification({
        body: trimmedBody,
        // Create-time omission: an empty input means "not provided" here,
        // and the API stores null for omitted optional fields.
        title: title.trim() || undefined,
        url: url.trim() || undefined,
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
      setTitle('');
      setBody('');
      setUrl('');
      setSent(true);
    } catch (error) {
      console.error('Error creating notification:', error);
      dialog.error(t('developerTools.notifFailed'));
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="bg-white rounded-lg border border-yellow-200 p-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('developerTools.notifTitleLabel')}
          aria-label={t('developerTools.notifTitleLabel')}
        />
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={t('developerTools.notifUrlPlaceholder')}
          aria-label={t('developerTools.notifUrlLabel')}
        />
      </div>
      <Input
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={t('developerTools.notifBodyLabel')}
        aria-label={t('developerTools.notifBodyLabel')}
      />
      <div className="flex items-center gap-3">
        <Button
          onClick={handleSend}
          disabled={isSending || !body.trim()}
          variant="ghost"
          className="border-yellow-400 hover:bg-yellow-100"
        >
          <Bell className="w-4 h-4 mr-2" />
          {isSending
            ? t('developerTools.notifSending')
            : t('developerTools.notifSend')}
        </Button>
        {sent && (
          <span className="text-xs text-yellow-800">
            {t('developerTools.notifSent')}
          </span>
        )}
      </div>
    </div>
  );
}

export function DeveloperToolsPage() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const queryClient = useQueryClient();
  const [isGeneratingMockData, setIsGeneratingMockData] = useState(false);
  const [isNuking, setIsNuking] = useState(false);

  const handleNukeData = async () => {
    const confirmed = await dialog.showDialog({
      title: t('developerTools.nukeConfirmTitle'),
      message: t('developerTools.nukeConfirmMessage'),
      icon: 'warning',
      primaryButton: {
        label: t('developerTools.nukeConfirmButton'),
        variant: 'destructive',
      },
      showCancel: true,
    });

    if (!confirmed) return;

    setIsNuking(true);
    try {
      const { deleted } = await nukeAllPositions();
      queryClient.invalidateQueries();
      await dialog.success(t('developerTools.nukeSuccess', { count: deleted }));
    } catch (error) {
      console.error('Error nuking positions/transactions:', error);
      dialog.error(t('developerTools.nukeFailed'));
    } finally {
      setIsNuking(false);
    }
  };

  const handleGenerateMockTransactions = async () => {
    const confirmed = await dialog.showDialog({
      title: t('settings.mockTransactionsConfirmTitle'),
      message: t('settings.mockTransactionsConfirmMessage'),
      icon: 'warning',
      primaryButton: { label: t('settings.generate'), variant: 'default' },
      showCancel: true,
    });

    if (!confirmed) return;

    setIsGeneratingMockData(true);
    try {
      await batchAddMockTransactions(100, addTransaction);
      queryClient.invalidateQueries();
      await dialog.success(t('settings.mockTransactionsSuccess'));
    } catch (error) {
      console.error('Error generating mock transactions:', error);
      dialog.error(t('settings.mockTransactionsFailed'));
    } finally {
      setIsGeneratingMockData(false);
    }
  };

  const handleGenerateMockCashflows = async () => {
    const confirmed = await dialog.showDialog({
      title: t('settings.mockCashflowsConfirmTitle'),
      message: t('settings.mockCashflowsConfirmMessage'),
      icon: 'warning',
      primaryButton: { label: t('settings.generate'), variant: 'default' },
      showCancel: true,
    });

    if (!confirmed) return;

    setIsGeneratingMockData(true);
    try {
      await batchAddMockCashflows(100, addCashflow);
      queryClient.invalidateQueries();
      await dialog.success(t('settings.mockCashflowsSuccess'));
    } catch (error) {
      console.error('Error generating mock cashflows:', error);
      dialog.error(t('settings.mockCashflowsFailed'));
    } finally {
      setIsGeneratingMockData(false);
    }
  };

  const handleGenerateMockFXConversions = async () => {
    const confirmed = await dialog.showDialog({
      title: t('settings.mockFXConversionsConfirmTitle'),
      message: t('settings.mockFXConversionsConfirmMessage'),
      icon: 'warning',
      primaryButton: { label: t('settings.generate'), variant: 'default' },
      showCancel: true,
    });

    if (!confirmed) return;

    setIsGeneratingMockData(true);
    try {
      await batchAddMockFXConversions(100, addFXConversion);
      queryClient.invalidateQueries();
      await dialog.success(t('settings.mockFXConversionsSuccess'));
    } catch (error) {
      console.error('Error generating mock FX conversions:', error);
      dialog.error(t('settings.mockFXConversionsFailed'));
    } finally {
      setIsGeneratingMockData(false);
    }
  };

  const handleGenerateMockPositions = async () => {
    const confirmed = await dialog.showDialog({
      title: t('settings.mockPositionsConfirmTitle'),
      message: t('settings.mockPositionsConfirmMessage'),
      icon: 'warning',
      primaryButton: { label: t('settings.generate'), variant: 'default' },
      showCancel: true,
    });

    if (!confirmed) return;

    setIsGeneratingMockData(true);
    try {
      await batchAddMockPositions(20, createPosition, addTransaction);
      queryClient.invalidateQueries();
      await dialog.success(t('settings.mockPositionsSuccess'));
    } catch (error) {
      console.error('Error generating mock positions:', error);
      dialog.error(t('settings.mockPositionsFailed'));
    } finally {
      setIsGeneratingMockData(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-gray-900">{t('developerTools.title')}</h2>
        <p className="text-gray-600 mt-1">{t('developerTools.description')}</p>
      </div>

      <Card className="border-dashed border-2 border-yellow-300 bg-yellow-50/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-yellow-900">
            <Code className="w-5 h-5" />
            {t('settings.developerTools')}
          </CardTitle>
          <CardDescription className="text-yellow-800">
            {t('settings.developerToolsDescription')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-4">
            <Button
              onClick={handleGenerateMockTransactions}
              disabled={isGeneratingMockData}
              variant="ghost"
              className="w-full border-yellow-400 hover:bg-yellow-100"
            >
              <Database className="w-4 h-4 mr-2" />
              {isGeneratingMockData
                ? t('settings.generating')
                : t('settings.mockTransactions')}
            </Button>
            <Button
              onClick={handleGenerateMockCashflows}
              disabled={isGeneratingMockData}
              variant="ghost"
              className="w-full border-yellow-400 hover:bg-yellow-100"
            >
              <Database className="w-4 h-4 mr-2" />
              {isGeneratingMockData
                ? t('settings.generating')
                : t('settings.mockCashflows')}
            </Button>
            <Button
              onClick={handleGenerateMockFXConversions}
              disabled={isGeneratingMockData}
              variant="ghost"
              className="w-full border-yellow-400 hover:bg-yellow-100"
            >
              <Database className="w-4 h-4 mr-2" />
              {isGeneratingMockData
                ? t('settings.generating')
                : t('settings.mockFXConversions')}
            </Button>
            <Button
              onClick={handleGenerateMockPositions}
              disabled={isGeneratingMockData}
              variant="ghost"
              className="w-full border-yellow-400 hover:bg-yellow-100"
            >
              <Database className="w-4 h-4 mr-2" />
              {isGeneratingMockData
                ? t('settings.generating')
                : t('settings.mockPositions')}
            </Button>
          </div>
          <p className="text-xs text-yellow-800 mt-2">
            {t('settings.developerToolsWarning')}
          </p>

          <div className="border-t border-yellow-300 pt-4 mt-2">
            <div className="flex items-center gap-2 mb-3">
              <Bell className="w-4 h-4 text-yellow-700" />
              <span className="text-sm font-semibold text-yellow-900">
                {t('developerTools.notifWidgetTitle')}
              </span>
            </div>
            <p className="text-xs text-yellow-700 mb-4">
              {t('developerTools.notifWidgetDescription')}
            </p>
            <NotificationFireWidget />
          </div>

          <div className="border-t border-yellow-300 pt-4 mt-2">
            <div className="flex items-center gap-2 mb-3">
              <TagIcon className="w-4 h-4 text-yellow-700" />
              <span className="text-sm font-semibold text-yellow-900">
                {t('tags.playground')}
              </span>
            </div>
            <p className="text-xs text-yellow-700 mb-4">
              {t('tags.playgroundDescription')}
            </p>
            <TagSelectorPlayground />
          </div>

          <div className="border-t border-red-300 pt-4 mt-2">
            <div className="flex items-center gap-2 mb-3">
              <Trash2 className="w-4 h-4 text-red-600" />
              <span className="text-sm font-semibold text-red-700">
                {t('developerTools.nukeTitle')}
              </span>
            </div>
            <p className="text-xs text-red-700/80 mb-4">
              {t('developerTools.nukeDescription')}
            </p>
            <Button
              onClick={handleNukeData}
              disabled={isNuking}
              variant="ghost"
              className="border-red-400 text-red-700 hover:bg-red-100"
            >
              <Trash2 className="w-4 h-4 mr-2" />
              {isNuking
                ? t('developerTools.nuking')
                : t('developerTools.nukeButton')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
