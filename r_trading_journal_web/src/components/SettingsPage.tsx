import {
  batchAddMockTransactions,
  batchAddMockCashflows,
  batchAddMockFXConversions,
  batchAddMockPositions,
} from '../utils/mockData';
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Decimal } from '../utils/decimal';
import {
  addTransaction,
  addCashflow,
  addFXConversion,
  createPosition,
} from '../utils/api';
import { useUserSettings, useUpdateUserSettings } from '../hooks';
import { useDialog } from './DialogProvider';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './ds-primitives/card';
import { Button } from './ds-primitives/button';
import { DecimalInput } from './ds-primitives/decimal-input';
import { Label } from './ds-primitives/label';
import { CurrencySelect } from './ds-primitives/currency-select';
import { Switch } from './ds-primitives/switch';
import { Separator } from './ds-primitives/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ds-primitives/select';
import { TagSelector } from './TagSelector';
import { useTags } from '../hooks';
import {
  DollarSign,
  AlertTriangle,
  Repeat,
  Code,
  Database,
  Languages,
  Tag as TagIcon,
} from 'lucide-react';
import { formatCurrency } from '../utils/calculations';
import { SettingsShimmer } from './LoadingShimmers';
import { applyLanguagePreference } from '../utils/language';
import i18n from '../i18n';

interface SettingsPageProps {
  nav: Decimal;
  isLoading?: boolean;
}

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

export function SettingsPage({
  nav,
  isLoading: initialLoading,
}: SettingsPageProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const queryClient = useQueryClient();
  const settingsQuery = useUserSettings();
  const updateSettingsMutation = useUpdateUserSettings();
  const [currency, setCurrency] = useState('USD');
  const [rPercentage, setRPercentage] = useState<Decimal | null>(
    new Decimal('1.0'),
  );
  const [includeFXInPerformance, setIncludeFXInPerformance] = useState(false);
  const [preferredLanguage, setPreferredLanguage] = useState<string>('system');
  const isLoading = settingsQuery.isLoading || initialLoading;
  const isSaving = updateSettingsMutation.isPending;
  const [isGeneratingMockData, setIsGeneratingMockData] = useState(false);

  // Sync local form state with query data
  useEffect(() => {
    if (settingsQuery.data) {
      setCurrency(settingsQuery.data.currency);
      setRPercentage(settingsQuery.data.rPercentage);
      setIncludeFXInPerformance(
        settingsQuery.data.includeFXInPerformance || false,
      );
      setPreferredLanguage(settingsQuery.data.preferredLanguage ?? 'system');
    }
  }, [settingsQuery.data]);

  const handleSave = async () => {
    try {
      const nextLanguage =
        preferredLanguage === 'system' ? null : preferredLanguage;
      await updateSettingsMutation.mutateAsync({
        currency,
        rPercentage: rPercentage ?? new Decimal('1.0'),
        includeFXInPerformance,
        preferredLanguage: nextLanguage,
      });
      await applyLanguagePreference(nextLanguage);
      await dialog.success(i18n.t('settings.settingsSavedSuccess'));
    } catch (error) {
      console.error('Error saving settings:', error);
      dialog.error(t('settings.settingsSaveFailed'));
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

  const rValue = nav.times(rPercentage ?? 0).div(100);

  if (isLoading) {
    return <SettingsShimmer />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-gray-900">{t('settings.title')}</h2>
        <p className="text-gray-600 mt-1">
          {t('settings.configurePreferences')}
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <DollarSign className="w-5 h-5" />
              {t('settings.currencySettings')}
            </CardTitle>
            <CardDescription>
              {t('settings.currencySettingsDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="currency">{t('settings.primaryCurrency')}</Label>
              <CurrencySelect
                value={currency}
                onValueChange={setCurrency}
                id="currency"
              />
              <p className="text-xs text-gray-500">
                {t('settings.currencyNote')}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" />
              {t('settings.riskManagement')}
            </CardTitle>
            <CardDescription>
              {t('settings.riskManagementDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="rPercentage">{t('settings.rUnit')}</Label>
              <DecimalInput
                id="rPercentage"
                value={rPercentage}
                onChange={(v) => setRPercentage(v)}
              />
              <p className="text-xs text-gray-500">
                {t('settings.rUnitDescription')}
              </p>
            </div>

            {nav.gt(0) && settingsQuery.data && (
              <div className="p-3 bg-primary/5 rounded-lg border border-primary/20">
                <div className="text-sm text-fg">
                  {t('settings.currentRValue')}:{' '}
                  <span>
                    {formatCurrency(rValue, settingsQuery.data.currency)}
                  </span>
                </div>
                <div className="text-xs text-fg-muted mt-1">
                  {t('settings.basedOnNav', {
                    nav: formatCurrency(nav, settingsQuery.data.currency),
                    percentage: rPercentage,
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Languages className="w-5 h-5" />
              {t('settings.languageSettings')}
            </CardTitle>
            <CardDescription>
              {t('settings.languageSettingsDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="preferredLanguage">
                {t('settings.preferredLanguage')}
              </Label>
              <Select
                value={preferredLanguage}
                onValueChange={setPreferredLanguage}
              >
                <SelectTrigger id="preferredLanguage">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">
                    {t('settings.languageSystemDefault')}
                  </SelectItem>
                  <SelectItem value="en">English</SelectItem>
                  <SelectItem value="zh-TW">繁體中文</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-gray-500">
                {t('settings.preferredLanguageDescription')}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Repeat className="w-5 h-5" />
              {t('settings.performanceSettings')}
            </CardTitle>
            <CardDescription>
              {t('settings.performanceSettingsDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="includeFXInPerformance">
                {t('settings.includeFXInPerformance')}
              </Label>
              <Switch
                id="includeFXInPerformance"
                checked={includeFXInPerformance}
                onCheckedChange={setIncludeFXInPerformance}
              />
              <p className="text-xs text-gray-500">
                {t('settings.includeFXInPerformanceDescription')}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex justify-end">
        <Button
          onClick={handleSave}
          disabled={isSaving || isLoading}
          className="bg-primary hover:bg-primary/90"
        >
          {isSaving ? t('settings.saving') : t('settings.saveSettings')}
        </Button>
      </div>

      <Separator />

      <Separator />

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
              variant="outline"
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
              variant="outline"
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
              variant="outline"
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
              variant="outline"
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
        </CardContent>
      </Card>
    </div>
  );
}
