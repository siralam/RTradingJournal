import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoginPage } from './components/LoginPage'
import { Dashboard } from './components/Dashboard'
import { TransactionManager } from './components/transactions/TransactionManager'
import { CashflowManager } from './components/CashflowManager'
import { FXConversionManager } from './components/FXConversionManager'
import { PositionList } from './components/positions/PositionList'
import { SettingsPage } from './components/SettingsPage'
import { DialogProvider } from './components/DialogProvider'
import { ImportDataDialog } from './components/ImportDataDialog'
import { AppHeader } from './components/AppHeader'
import { AppFooter } from './components/AppFooter'
import { Tabs, TabsContent } from './components/ui/tabs'
import { TrendingUp, LayoutDashboard, ArrowLeftRight, Briefcase, DollarSign, Repeat, Settings } from 'lucide-react'
import { useAuth, usePortfolioData } from './hooks'

const TAB_ICONS: Record<string, React.ReactNode> = {
  dashboard: <LayoutDashboard className="w-5 h-5" />,
  positions: <Briefcase className="w-5 h-5" />,
  transactions: <ArrowLeftRight className="w-5 h-5" />,
  cashflows: <DollarSign className="w-5 h-5" />,
  fxconversions: <Repeat className="w-5 h-5" />,
  settings: <Settings className="w-5 h-5" />,
}

const TAB_LABEL_KEYS: Record<string, string> = {
  dashboard: 'nav.dashboard',
  positions: 'nav.positions',
  transactions: 'nav.transactions',
  cashflows: 'nav.cashflows',
  fxconversions: 'nav.fxConversions',
  settings: 'nav.settings',
}

function AppContent() {
  const { t } = useTranslation()
  const { isAuthenticated, isCheckingSession, handleLogin, handleLogout } = useAuth()

  const {
    transactions, positionRecords, cashflows, fxConversions, tags, settings,
    positions, metrics, positionMetadata, isLoading,
    dateFilter, setDateFilter,
    selectedTagFilter, toggleTagFilter, clearTagFilters,
  } = usePortfolioData(isAuthenticated)

  // Navigation
  const [activeTab, setActiveTab] = useState('dashboard')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  // Quick-add triggers
  const [triggerAddPosition, setTriggerAddPosition] = useState(false)
  const [triggerAddTransaction, setTriggerAddTransaction] = useState(false)
  const [triggerAddCashflow, setTriggerAddCashflow] = useState(false)
  const [triggerAddFXConversion, setTriggerAddFXConversion] = useState(false)
  const [showImportDialog, setShowImportDialog] = useState(false)

  if (isCheckingSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <TrendingUp className="w-12 h-12 text-primary mx-auto mb-4 animate-pulse" />
          <p className="text-gray-600">{t('common.loading')}</p>
        </div>
      </div>
    )
  }

  if (!isAuthenticated) {
    return <LoginPage onLogin={handleLogin} />
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <AppHeader
        activeTab={activeTab}
        onTabChange={setActiveTab}
        currency={settings.currency}
        mobileMenuOpen={mobileMenuOpen}
        onMobileMenuOpenChange={setMobileMenuOpen}
        onAddPosition={() => { setActiveTab('positions'); setTriggerAddPosition(true) }}
        onAddTransaction={() => { setActiveTab('transactions'); setTriggerAddTransaction(true) }}
        onAddCashflow={() => { setActiveTab('cashflows'); setTriggerAddCashflow(true) }}
        onAddFXConversion={() => { setActiveTab('fxconversions'); setTriggerAddFXConversion(true) }}
        onShowImport={() => setShowImportDialog(true)}
        onLogout={handleLogout}
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-8">
        {/* Mobile Page Title */}
        <div className="md:hidden mb-4">
          <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
            {TAB_ICONS[activeTab]}
            {t(TAB_LABEL_KEYS[activeTab])}
          </h2>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsContent value="dashboard">
            <Dashboard
              metrics={metrics}
              positions={positions}
              dateFilter={dateFilter}
              onDateFilterChange={setDateFilter}
              tags={tags}
              selectedTags={selectedTagFilter}
              currency={settings.currency}
              onToggleTagFilter={toggleTagFilter}
              onClearTagFilters={clearTagFilters}
              isLoading={isLoading}
              onAddPosition={() => { setActiveTab('positions'); setTriggerAddPosition(true) }}
            />
          </TabsContent>

          <TabsContent value="positions">
            <PositionList
              positions={positions}
              tags={tags}
              currency={settings.currency}
              rPercentage={settings.rPercentage}
              nav={metrics.nav}
              positionRecords={positionRecords}
              positionMetadata={positionMetadata}
              transactions={transactions}
              openAddDialog={triggerAddPosition}
              onAddDialogClose={() => setTriggerAddPosition(false)}
              isLoading={isLoading}
            />
          </TabsContent>

          <TabsContent value="transactions">
            <TransactionManager
              transactions={transactions}
              positions={positions}
              tags={tags}
              currency={settings.currency}
              openAddDialog={triggerAddTransaction}
              onAddDialogClose={() => setTriggerAddTransaction(false)}
              isLoading={isLoading}
            />
          </TabsContent>

          <TabsContent value="cashflows">
            <CashflowManager
              cashflows={cashflows}
              tags={tags}
              currency={settings.currency}
              openAddDialog={triggerAddCashflow}
              onAddDialogClose={() => setTriggerAddCashflow(false)}
              isLoading={isLoading}
            />
          </TabsContent>

          <TabsContent value="fxconversions">
            <FXConversionManager
              fxConversions={fxConversions}
              tags={tags}
              currency={settings.currency}
              openAddDialog={triggerAddFXConversion}
              onAddDialogClose={() => setTriggerAddFXConversion(false)}
              isLoading={isLoading}
            />
          </TabsContent>

          <TabsContent value="settings">
            <SettingsPage
              tags={tags}
              nav={metrics.nav}
              isLoading={isLoading}
            />
          </TabsContent>
        </Tabs>
      </main>

      <AppFooter />

      <ImportDataDialog open={showImportDialog} onOpenChange={setShowImportDialog} />
    </div>
  )
}

export default function App() {
  return (
    <DialogProvider>
      <AppContent />
    </DialogProvider>
  )
}
