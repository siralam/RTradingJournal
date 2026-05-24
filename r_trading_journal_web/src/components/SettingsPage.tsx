import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Decimal } from '../utils/decimal';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ds-primitives/select';
import { DollarSign, AlertTriangle, Repeat, Languages } from 'lucide-react';
import { formatCurrency } from '../utils/calculations';
import { SettingsShimmer } from './LoadingShimmers';
import { applyLanguagePreference } from '../utils/language';
import i18n from '../i18n';

interface SettingsPageProps {
  nav: Decimal;
  isLoading?: boolean;
}

export function SettingsPage({
  nav,
  isLoading: initialLoading,
}: SettingsPageProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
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
    </div>
  );
}
