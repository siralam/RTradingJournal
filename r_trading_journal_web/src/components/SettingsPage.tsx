import { batchAddMockTransactions, batchAddMockCashflows, batchAddMockFXConversions, batchAddMockPositions } from '../utils/mockData'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { UserSettings, Tag } from '../types'
import { getUserSettings, updateUserSettings, addTransaction, addCashflow, addFXConversion, createPosition } from '../utils/api'
import { useDialog } from './DialogProvider'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Switch } from './ui/switch'
import { Separator } from './ui/separator'
import { TagManager } from './TagManager'
import { Settings, DollarSign, AlertTriangle, Repeat, Code, Database } from 'lucide-react'
import { formatCurrency } from '../utils/calculations'
import { SettingsShimmer } from './LoadingShimmers'

interface SettingsPageProps {
  tags: Tag[]
  onTagsChange: () => void
  onSettingsChange: () => void
  nav: number
  isLoading?: boolean
}

const CURRENCIES = [
  { code: 'USD', name: 'US Dollar' },
  { code: 'EUR', name: 'Euro' },
  { code: 'GBP', name: 'British Pound' },
  { code: 'JPY', name: 'Japanese Yen' },
  { code: 'CAD', name: 'Canadian Dollar' },
  { code: 'AUD', name: 'Australian Dollar' },
  { code: 'CHF', name: 'Swiss Franc' }
]

export function SettingsPage({ tags, onTagsChange, onSettingsChange, nav, isLoading: initialLoading }: SettingsPageProps) {
  const { t } = useTranslation()
  const dialog = useDialog()
  const [currency, setCurrency] = useState('USD')
  const [rPercentage, setRPercentage] = useState('1.0')
  const [includeFXInPerformance, setIncludeFXInPerformance] = useState(false)
  const [isLoading, setIsLoading] = useState(initialLoading || true)
  const [isSaving, setIsSaving] = useState(false)
  const [isGeneratingMockData, setIsGeneratingMockData] = useState(false)

  useEffect(() => {
    loadSettings()
  }, [])

  const loadSettings = async () => {
    setIsLoading(true)
    try {
      const settings = await getUserSettings()
      setCurrency(settings.currency)
      setRPercentage(settings.rPercentage.toString())
      setIncludeFXInPerformance(settings.includeFXInPerformance || false)
    } catch (error) {
      console.error('Error loading settings:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const handleSave = async () => {
    setIsSaving(true)
    try {
      await updateUserSettings({
        currency,
        rPercentage: parseFloat(rPercentage),
        includeFXInPerformance
      })
      onSettingsChange()
      await dialog.success('Settings saved successfully!')
    } catch (error) {
      console.error('Error saving settings:', error)
      dialog.error('Failed to save settings. Please try again.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleGenerateMockTransactions = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Generate Mock Transactions',
      message: 'This will add 100 mock transactions to your database. This is for testing pagination. Continue?',
      icon: 'warning',
      primaryButton: { label: 'Generate', variant: 'default' },
      showCancel: true
    })
    
    if (!confirmed) return

    setIsGeneratingMockData(true)
    try {
      await batchAddMockTransactions(100, addTransaction)
      onSettingsChange()
      await dialog.success('Successfully generated 100 mock transactions!')
    } catch (error) {
      console.error('Error generating mock transactions:', error)
      dialog.error('Failed to generate mock transactions. Please try again.')
    } finally {
      setIsGeneratingMockData(false)
    }
  }

  const handleGenerateMockCashflows = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Generate Mock Cashflows',
      message: 'This will add 100 mock cashflows to your database. This is for testing pagination. Continue?',
      icon: 'warning',
      primaryButton: { label: 'Generate', variant: 'default' },
      showCancel: true
    })
    
    if (!confirmed) return

    setIsGeneratingMockData(true)
    try {
      await batchAddMockCashflows(100, addCashflow)
      onSettingsChange()
      await dialog.success('Successfully generated 100 mock cashflows!')
    } catch (error) {
      console.error('Error generating mock cashflows:', error)
      dialog.error('Failed to generate mock cashflows. Please try again.')
    } finally {
      setIsGeneratingMockData(false)
    }
  }

  const handleGenerateMockFXConversions = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Generate Mock FX Conversions',
      message: 'This will add 100 mock FX conversions to your database. This is for testing pagination. Continue?',
      icon: 'warning',
      primaryButton: { label: 'Generate', variant: 'default' },
      showCancel: true
    })
    
    if (!confirmed) return

    setIsGeneratingMockData(true)
    try {
      await batchAddMockFXConversions(100, addFXConversion)
      onSettingsChange()
      await dialog.success('Successfully generated 100 mock FX conversions!')
    } catch (error) {
      console.error('Error generating mock FX conversions:', error)
      dialog.error('Failed to generate mock FX conversions. Please try again.')
    } finally {
      setIsGeneratingMockData(false)
    }
  }

  const handleGenerateMockPositions = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Generate Mock Positions',
      message: 'This will create 20 mock positions (each with 1-5 transactions) in your database. This is for testing. Continue?',
      icon: 'warning',
      primaryButton: { label: 'Generate', variant: 'default' },
      showCancel: true
    })
    
    if (!confirmed) return

    setIsGeneratingMockData(true)
    try {
      await batchAddMockPositions(20, createPosition, addTransaction)
      onSettingsChange()
      await dialog.success('Successfully generated 20 mock positions!')
    } catch (error) {
      console.error('Error generating mock positions:', error)
      dialog.error('Failed to generate mock positions. Please try again.')
    } finally {
      setIsGeneratingMockData(false)
    }
  }

  const rValue = (nav * parseFloat(rPercentage)) / 100

  if (isLoading) {
    return <SettingsShimmer />
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-gray-900">{t('settings.title')}</h2>
        <p className="text-gray-600 mt-1">{t('settings.configurePreferences')}</p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <DollarSign className="w-5 h-5" />
              {t('settings.currencySettings')}
            </CardTitle>
            <CardDescription>{t('settings.currencySettingsDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="currency">{t('settings.primaryCurrency')}</Label>
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger id="currency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map(curr => (
                    <SelectItem key={curr.code} value={curr.code}>
                      {curr.code} - {curr.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
            <CardDescription>{t('settings.riskManagementDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="rPercentage">{t('settings.rUnit')}</Label>
              <Input
                id="rPercentage"
                type="number"
                step="0.1"
                min="0.1"
                max="10"
                value={rPercentage}
                onChange={(e) => setRPercentage(e.target.value)}
              />
              <p className="text-xs text-gray-500">
                {t('settings.rUnitDescription')}
              </p>
            </div>

            {nav > 0 && (
              <div className="p-3 bg-primary/5 rounded-lg border border-primary/20">
                <div className="text-sm text-foreground">
                  {t('settings.currentRValue')}: <span>{formatCurrency(rValue, currency)}</span>
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {t('settings.basedOnNav', { nav: formatCurrency(nav, currency), percentage: rPercentage })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Repeat className="w-5 h-5" />
              {t('settings.performanceSettings')}
            </CardTitle>
            <CardDescription>{t('settings.performanceSettingsDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="includeFXInPerformance">{t('settings.includeFXInPerformance')}</Label>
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
        <Button onClick={handleSave} disabled={isSaving || isLoading} className="bg-primary hover:bg-primary/90">
          {isSaving ? t('settings.saving') : t('settings.saveSettings')}
        </Button>
      </div>

      <Separator />

      <TagManager tags={tags} onTagsChange={onTagsChange} />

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
              {isGeneratingMockData ? t('settings.generating') : t('settings.mockTransactions')}
            </Button>
            <Button
              onClick={handleGenerateMockCashflows}
              disabled={isGeneratingMockData}
              variant="outline"
              className="w-full border-yellow-400 hover:bg-yellow-100"
            >
              <Database className="w-4 h-4 mr-2" />
              {isGeneratingMockData ? t('settings.generating') : t('settings.mockCashflows')}
            </Button>
            <Button
              onClick={handleGenerateMockFXConversions}
              disabled={isGeneratingMockData}
              variant="outline"
              className="w-full border-yellow-400 hover:bg-yellow-100"
            >
              <Database className="w-4 h-4 mr-2" />
              {isGeneratingMockData ? t('settings.generating') : t('settings.mockFXConversions')}
            </Button>
            <Button
              onClick={handleGenerateMockPositions}
              disabled={isGeneratingMockData}
              variant="outline"
              className="w-full border-yellow-400 hover:bg-yellow-100"
            >
              <Database className="w-4 h-4 mr-2" />
              {isGeneratingMockData ? t('settings.generating') : t('settings.mockPositions')}
            </Button>
          </div>
          <p className="text-xs text-yellow-800 mt-2">
            {t('settings.developerToolsWarning')}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}