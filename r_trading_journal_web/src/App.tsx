import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { motion } from 'framer-motion'
import { LoginPage } from './components/LoginPage'
import { Dashboard } from './components/Dashboard'
import { TransactionManager } from './components/TransactionManager'
import { CashflowManager } from './components/CashflowManager'
import { FXConversionManager } from './components/FXConversionManager'
import { PositionList } from './components/PositionList'
import { SettingsPage } from './components/SettingsPage'
import { DialogProvider } from './components/DialogProvider'
import { ImportDataDialog } from './components/ImportDataDialog'
import { Button } from './components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs'
import { Badge } from './components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select'
import { TrendingUp, LayoutDashboard, ArrowLeftRight, Briefcase, Settings, LogOut, Plus, DollarSign, Menu, X, Repeat, Upload } from 'lucide-react'
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from './components/ui/sheet'
import { Transaction, Tag, Position, PortfolioMetrics, DateFilter, UserSettings, Cashflow, FXConversion } from './types'
import * as api from './utils/api'
import { calculatePositions, calculatePortfolioMetrics, filterTransactionsByDate } from './utils/calculations'
import { getBatchPrices } from './utils/marketData'

function AppContent() {
  const { t } = useTranslation()
  const [accessToken, setAccessToken] = useState<string | null>(null)
  const [isCheckingSession, setIsCheckingSession] = useState(true)
  
  // Data state
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [cashflows, setCashflows] = useState<Cashflow[]>([])
  const [fxConversions, setFXConversions] = useState<FXConversion[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [positionRecords, setPositionRecords] = useState<any[]>([])
  const [positionTags, setPositionTags] = useState<Record<string, string[]>>({})
  const [positionMetadata, setPositionMetadata] = useState<Record<string, any>>({})
  const [settings, setSettings] = useState<UserSettings>({ currency: 'USD', rPercentage: 1.0 })
  const [currentPrices, setCurrentPrices] = useState<Record<string, number>>({})
  
  // Computed state
  const [positions, setPositions] = useState<Position[]>([])
  const [metrics, setMetrics] = useState<PortfolioMetrics>({
    nav: 0,
    totalPnl: 0,
    twrr: 0,
    marketExposure: 0,
    cashBalance: 0
  })
  
  // UI state
  const [activeTab, setActiveTab] = useState('dashboard')
  const [dateFilter, setDateFilter] = useState<DateFilter>('ALL')
  const [selectedTagFilter, setSelectedTagFilter] = useState<string[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [triggerAddPosition, setTriggerAddPosition] = useState(false)
  const [triggerAddTransaction, setTriggerAddTransaction] = useState(false)
  const [triggerAddCashflow, setTriggerAddCashflow] = useState(false)
  const [triggerAddFXConversion, setTriggerAddFXConversion] = useState(false)
  const [showImportDialog, setShowImportDialog] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false)

  // Check for existing session on mount
  useEffect(() => {
    checkSession()
  }, [])

  // Auto-logout when any authenticated request receives a 401
  useEffect(() => {
    api.onUnauthorized(() => {
      localStorage.removeItem('accessToken')
      api.setAccessToken(null)
      setAccessToken(null)
      setTransactions([])
      setCashflows([])
      setFXConversions([])
      setTags([])
      setPositions([])
    })
    return () => { api.onUnauthorized(null) }
  }, [])

  // Load data when logged in
  useEffect(() => {
    if (accessToken) {
      loadAllData()
    }
  }, [accessToken])

  // Recalculate when data changes
  useEffect(() => {
    if (accessToken && transactions.length >= 0) {
      recalculate()
    }
  }, [transactions, positionTags, positionMetadata, settings, dateFilter, selectedTagFilter])

  const checkSession = async () => {
    try {
      // Check localStorage for existing token
      const storedToken = localStorage.getItem('accessToken')
      if (storedToken) {
        api.setAccessToken(storedToken)
        setAccessToken(storedToken)
      }
    } catch (error) {
      console.error('Error checking session:', error)
    } finally {
      setIsCheckingSession(false)
    }
  }

  const handleLogin = (token: string) => {
    // Store token in localStorage for persistence
    localStorage.setItem('accessToken', token)
    setAccessToken(token)
  }

  const handleLogout = async () => {
    // Clear token from localStorage
    localStorage.removeItem('accessToken')
    api.setAccessToken(null)
    setAccessToken(null)
    setTransactions([])
    setCashflows([])
    setFXConversions([])
    setTags([])
    setPositions([])
  }

  const loadAllData = async () => {
    setIsLoading(true)
    try {
      const [positionsData, txns, cfs, fxcs, userTags, userSettings] = await Promise.all([
        api.getPositions(),
        api.getTransactions(),
        api.getCashflows(),
        api.getFXConversions(),
        api.getTags(),
        api.getUserSettings()
      ])

      // Extract position tags and metadata from position records
      // This replaces the legacy getPositionTags() and getPositionsMetadata() calls
      const extractedPositionTags: Record<string, string[]> = {}
      const extractedPositionMetadata: Record<string, any> = {}
      
      if (positionsData && Array.isArray(positionsData)) {
        positionsData.forEach((pos: any) => {
          extractedPositionTags[pos.ticker] = pos.tags || []
          extractedPositionMetadata[pos.ticker] = {
            initialStopLoss: pos.initialStopLoss,
            currentStopLoss: pos.currentStopLoss,
            exchange: pos.exchange,
            entryDateTime: pos.entryDate,
            remarks: pos.remarks
          }
        })
      }

      // Store position records for later use (for updates/deletes)
      setPositionRecords(positionsData || [])
      setTransactions(txns || [])
      setCashflows(cfs || [])
      setFXConversions(fxcs || [])
      setTags(userTags || [])
      setPositionTags(extractedPositionTags)
      setPositionMetadata(extractedPositionMetadata)
      setSettings(userSettings || { currency: 'USD', rPercentage: 1.0 })
    } catch (error) {
      console.error('Error loading data:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const recalculate = async () => {
    try {
      // Filter transactions by date
      const filteredTransactions = filterTransactionsByDate(transactions, dateFilter)

      // Get unique tickers
      const tickerSet = new Set<string>()
      const tickerAssetTypes: Array<{ ticker: string; assetType: 'STOCK' | 'CRYPTO' }> = []
      
      filteredTransactions.forEach(txn => {
        if (txn.ticker && txn.assetType && !tickerSet.has(txn.ticker)) {
          tickerSet.add(txn.ticker)
          tickerAssetTypes.push({ ticker: txn.ticker, assetType: txn.assetType })
        }
      })

      // Fetch current prices from server
      let prices: Record<string, number> = {}
      if (tickerAssetTypes.length > 0) {
        prices = await getBatchPrices(tickerAssetTypes)
      }
      setCurrentPrices(prices)

      // Calculate positions with full transaction history (not filtered)
      const calculatedPositions = calculatePositions(
        transactions, // Use all transactions for accurate position calculation
        prices,
        positionTags,
        positionMetadata,
        settings.rPercentage,
        0 // We'll calculate NAV first
      )

      // Calculate metrics (using all cashflows, not filtered by date)
      const calculatedMetrics = calculatePortfolioMetrics(filteredTransactions, cashflows, calculatedPositions)

      // Recalculate positions with correct NAV for R calculation
      const finalPositions = calculatePositions(
        transactions,
        prices,
        positionTags,
        positionMetadata,
        settings.rPercentage,
        calculatedMetrics.nav
      )
      
      // Debug logging
      console.log('Position Calculation Debug:', {
        totalTransactions: transactions.length,
        transactionsWithAssetType: transactions.filter(t => t.assetType).length,
        buyTransactions: transactions.filter(t => t.type === 'BUY').length,
        uniqueTickers: [...new Set(transactions.filter(t => t.ticker).map(t => t.ticker))],
        calculatedPositions: finalPositions.length,
        openPositions: finalPositions.filter(p => p.isOpen).length,
        prices: Object.keys(prices).length
      })

      // Apply tag filter
      let filteredPositions = finalPositions
      if (selectedTagFilter.length > 0) {
        filteredPositions = finalPositions.filter(pos =>
          selectedTagFilter.some(tagId => pos.tags.includes(tagId))
        )
      }

      setPositions(filteredPositions)
      setMetrics(calculatedMetrics)
    } catch (error) {
      console.error('Error recalculating portfolio:', error)
    }
  }

  const toggleTagFilter = (tagId: string) => {
    setSelectedTagFilter(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    )
  }

  const clearTagFilters = () => {
    setSelectedTagFilter([])
  }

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

  if (!accessToken) {
    return <LoginPage onLogin={handleLogin} />
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Top Header Bar */}
          <div className="flex justify-between items-center h-16">
            {/* Mobile Navigation Menu */}
            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild className="md:hidden">
                <Button variant="ghost" size="icon">
                  <Menu className="w-5 h-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 p-0">
                <div className="flex flex-col h-full">
                  {/* Header */}
                  <div className="p-6 border-b">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-6 h-6 text-primary" />
                      <h2 className="text-lg text-foreground">{t('app.portfolioName')}</h2>
                    </div>
                    <p className="text-sm text-muted-foreground mt-1">{t('common.currency')}: {settings.currency}</p>
                  </div>
                  
                  {/* Navigation */}
                  <div className="flex-1 py-4 px-3">
                    <nav className="space-y-1">
                      <button
                        onClick={() => {
                          setActiveTab('dashboard')
                          setMobileMenuOpen(false)
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
                          activeTab === 'dashboard' 
                            ? 'bg-primary/10 text-primary' 
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        <LayoutDashboard className="w-5 h-5" />
                        <span>{t('nav.dashboard')}</span>
                      </button>
                      
                      <button
                        onClick={() => {
                          setActiveTab('positions')
                          setMobileMenuOpen(false)
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
                          activeTab === 'positions' 
                            ? 'bg-primary/10 text-primary' 
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        <Briefcase className="w-5 h-5" />
                        <span>{t('nav.positions')}</span>
                      </button>
                      
                      <button
                        onClick={() => {
                          setActiveTab('transactions')
                          setMobileMenuOpen(false)
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
                          activeTab === 'transactions' 
                            ? 'bg-primary/10 text-primary' 
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        <ArrowLeftRight className="w-5 h-5" />
                        <span>{t('nav.transactions')}</span>
                      </button>

                      <button
                        onClick={() => {
                          setActiveTab('cashflows')
                          setMobileMenuOpen(false)
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
                          activeTab === 'cashflows' 
                            ? 'bg-primary/10 text-primary' 
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        <DollarSign className="w-5 h-5" />
                        <span>{t('nav.cashflows')}</span>
                      </button>

                      <button
                        onClick={() => {
                          setActiveTab('fxconversions')
                          setMobileMenuOpen(false)
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
                          activeTab === 'fxconversions' 
                            ? 'bg-primary/10 text-primary' 
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        <Repeat className="w-5 h-5" />
                        <span>{t('nav.fxConversions')}</span>
                      </button>

                      <button
                        onClick={() => {
                          setActiveTab('settings')
                          setMobileMenuOpen(false)
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
                          activeTab === 'settings' 
                            ? 'bg-primary/10 text-primary' 
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        <Settings className="w-5 h-5" />
                        <span>{t('nav.settings')}</span>
                      </button>

                      {/* Import Data Button */}
                      <div className="pt-3 mt-1 border-t">
                        <button
                          onClick={() => {
                            setShowImportDialog(true)
                            setMobileMenuOpen(false)
                          }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-foreground hover:bg-accent transition-colors"
                        >
                          <Upload className="w-5 h-5" />
                          <span>{t('nav.importData')}</span>
                        </button>
                      </div>
                    </nav>
                  </div>
                  
                  {/* Footer */}
                  <div className="p-4 border-t space-y-3">
                    <button
                      onClick={() => {
                        handleLogout()
                        setMobileMenuOpen(false)
                      }}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-foreground hover:bg-accent transition-colors"
                    >
                      <LogOut className="w-5 h-5" />
                      <span>{t('auth.signOut')}</span>
                    </button>
                    
                    <div className="pt-2 border-t space-y-2">
                      <div className="flex items-center justify-center gap-4 text-xs text-muted-foreground">
                        <a href="#" className="hover:text-primary transition-colors">{t('nav.help')}</a>
                        <span>•</span>
                        <a href="#" className="hover:text-primary transition-colors">{t('nav.privacy')}</a>
                        <span>•</span>
                        <a href="#" className="hover:text-primary transition-colors">{t('nav.terms')}</a>
                      </div>
                      <div className="text-center text-xs text-muted-foreground">
                        {t('app.version')} • {t('app.copyright')}
                      </div>
                    </div>
                  </div>
                </div>
              </SheetContent>
            </Sheet>
            
            <button 
              onClick={() => setActiveTab('dashboard')}
              className="flex items-center gap-2 md:gap-3 hover:opacity-80 transition-opacity"
            >
              <TrendingUp className="w-6 h-6 md:w-8 md:h-8 text-primary" />
              <div>
                <h1 className="text-primary text-lg md:text-2xl">{t('app.portfolioName')}</h1>
              </div>
              <Badge variant="outline" className="text-xs hidden sm:inline-flex">
                {settings.currency}
              </Badge>
            </button>
            
            {/* Desktop Actions */}
            <div className="hidden md:flex items-center gap-2">
              {/* Expandable Action Buttons */}
              <motion.button
                whileHover="expanded"
                initial="collapsed"
                onClick={() => {
                  setActiveTab('positions')
                  setTriggerAddPosition(true)
                }}
                className="flex items-center overflow-hidden rounded-md border border-gray-300 bg-white hover:border-primary hover:bg-primary/5 transition-colors"
              >
                <motion.div
                  variants={{
                    collapsed: { width: 36 },
                    expanded: { width: 'auto' }
                  }}
                  transition={{ duration: 0.2, ease: 'easeInOut' }}
                  className="flex items-center h-9"
                >
                  <div className="flex items-center justify-center w-9 flex-shrink-0">
                    <Briefcase className="w-4 h-4 text-primary" />
                  </div>
                  <motion.span
                    variants={{
                      collapsed: { opacity: 0, width: 0 },
                      expanded: { opacity: 1, width: 'auto' }
                    }}
                    transition={{ duration: 0.2 }}
                    className="pr-3 whitespace-nowrap text-sm text-foreground"
                  >
                    {t('actions.addPosition')}
                  </motion.span>
                </motion.div>
              </motion.button>

              <motion.button
                whileHover="expanded"
                initial="collapsed"
                onClick={() => {
                  setActiveTab('transactions')
                  setTriggerAddTransaction(true)
                }}
                className="flex items-center overflow-hidden rounded-md border border-gray-300 bg-white hover:border-primary hover:bg-primary/5 transition-colors"
              >
                <motion.div
                  variants={{
                    collapsed: { width: 36 },
                    expanded: { width: 'auto' }
                  }}
                  transition={{ duration: 0.2, ease: 'easeInOut' }}
                  className="flex items-center h-9"
                >
                  <div className="flex items-center justify-center w-9 flex-shrink-0">
                    <ArrowLeftRight className="w-4 h-4 text-primary" />
                  </div>
                  <motion.span
                    variants={{
                      collapsed: { opacity: 0, width: 0 },
                      expanded: { opacity: 1, width: 'auto' }
                    }}
                    transition={{ duration: 0.2 }}
                    className="pr-3 whitespace-nowrap text-sm text-foreground"
                  >
                    {t('actions.addTransaction')}
                  </motion.span>
                </motion.div>
              </motion.button>

              <motion.button
                whileHover="expanded"
                initial="collapsed"
                onClick={() => {
                  setActiveTab('cashflows')
                  setTriggerAddCashflow(true)
                }}
                className="flex items-center overflow-hidden rounded-md border border-gray-300 bg-white hover:border-primary hover:bg-primary/5 transition-colors"
              >
                <motion.div
                  variants={{
                    collapsed: { width: 36 },
                    expanded: { width: 'auto' }
                  }}
                  transition={{ duration: 0.2, ease: 'easeInOut' }}
                  className="flex items-center h-9"
                >
                  <div className="flex items-center justify-center w-9 flex-shrink-0">
                    <DollarSign className="w-4 h-4 text-primary" />
                  </div>
                  <motion.span
                    variants={{
                      collapsed: { opacity: 0, width: 0 },
                      expanded: { opacity: 1, width: 'auto' }
                    }}
                    transition={{ duration: 0.2 }}
                    className="pr-3 whitespace-nowrap text-sm text-foreground"
                  >
                    {t('actions.addCashflow')}
                  </motion.span>
                </motion.div>
              </motion.button>

              <motion.button
                whileHover="expanded"
                initial="collapsed"
                onClick={() => {
                  setActiveTab('fxconversions')
                  setTriggerAddFXConversion(true)
                }}
                className="flex items-center overflow-hidden rounded-md border border-gray-300 bg-white hover:border-primary hover:bg-primary/5 transition-colors"
              >
                <motion.div
                  variants={{
                    collapsed: { width: 36 },
                    expanded: { width: 'auto' }
                  }}
                  transition={{ duration: 0.2, ease: 'easeInOut' }}
                  className="flex items-center h-9"
                >
                  <div className="flex items-center justify-center w-9 flex-shrink-0">
                    <Repeat className="w-4 h-4 text-primary" />
                  </div>
                  <motion.span
                    variants={{
                      collapsed: { opacity: 0, width: 0 },
                      expanded: { opacity: 1, width: 'auto' }
                    }}
                    transition={{ duration: 0.2 }}
                    className="pr-3 whitespace-nowrap text-sm text-foreground"
                  >
                    {t('actions.addFXConversion')}
                  </motion.span>
                </motion.div>
              </motion.button>

              <div className="w-px h-6 bg-gray-300" />

              {/* Import Data Button */}
              <motion.button
                whileHover="expanded"
                initial="collapsed"
                onClick={() => setShowImportDialog(true)}
                className="flex items-center overflow-hidden rounded-md border border-gray-300 bg-white hover:border-primary hover:bg-primary/5 transition-colors"
              >
                <motion.div
                  variants={{
                    collapsed: { width: 36 },
                    expanded: { width: 'auto' }
                  }}
                  transition={{ duration: 0.2, ease: 'easeInOut' }}
                  className="flex items-center h-9"
                >
                  <div className="flex items-center justify-center w-9 flex-shrink-0">
                    <Upload className="w-4 h-4 text-primary" />
                  </div>
                  <motion.span
                    variants={{
                      collapsed: { opacity: 0, width: 0 },
                      expanded: { opacity: 1, width: 'auto' }
                    }}
                    transition={{ duration: 0.2 }}
                    className="pr-3 whitespace-nowrap text-sm text-foreground"
                  >
                    {t('nav.importData')}
                  </motion.span>
                </motion.div>
              </motion.button>

              <div className="w-px h-6 bg-gray-300" />
              
              <Button variant="ghost" onClick={handleLogout} size="sm" className="text-muted-foreground hover:text-foreground">
                <LogOut className="w-4 h-4 mr-2" />
                {t('auth.signOut')}
              </Button>
            </div>
          </div>
          
          {/* Desktop Navigation Tabs - Part of Header */}
          <div className="hidden md:block">
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="bg-transparent border-0 h-12 p-0 gap-0">
                <TabsTrigger 
                  value="dashboard" 
                  className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=inactive]:border-b-2 data-[state=inactive]:border-transparent rounded-none px-4 border-0"
                >
                  <LayoutDashboard className="w-4 h-4 mr-2" />
                  {t('nav.dashboard')}
                </TabsTrigger>
                <TabsTrigger 
                  value="positions"
                  className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=inactive]:border-b-2 data-[state=inactive]:border-transparent rounded-none px-4 border-0"
                >
                  <Briefcase className="w-4 h-4 mr-2" />
                  {t('nav.positions')}
                </TabsTrigger>
                <TabsTrigger 
                  value="transactions"
                  className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=inactive]:border-b-2 data-[state=inactive]:border-transparent rounded-none px-4 border-0"
                >
                  <ArrowLeftRight className="w-4 h-4 mr-2" />
                  {t('nav.transactions')}
                </TabsTrigger>
                <TabsTrigger 
                  value="cashflows"
                  className="data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:shadow-none data-[state=inactive]:border-b-2 data-[state=inactive]:border-transparent rounded-none px-4 border-0"
                >
                  <DollarSign className="w-4 h-4 mr-2" />
                  {t('nav.cashflows')}
                </TabsTrigger>
                <TabsTrigger 
                  value="fxconversions"
                  className="data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:shadow-none data-[state=inactive]:border-b-2 data-[state=inactive]:border-transparent rounded-none px-4 border-0"
                >
                  <Repeat className="w-4 h-4 mr-2" />
                  {t('nav.fxConversions')}
                </TabsTrigger>
                <TabsTrigger 
                  value="settings"
                  className="data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:shadow-none data-[state=inactive]:border-b-2 data-[state=inactive]:border-transparent rounded-none px-4 border-0"
                >
                  <Settings className="w-4 h-4 mr-2" />
                  {t('nav.settings')}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-8">
        {/* Mobile Page Title */}
        <div className="md:hidden mb-4">
          <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
            {activeTab === 'dashboard' && (
              <>
                <LayoutDashboard className="w-5 h-5" />
                {t('nav.dashboard')}
              </>
            )}
            {activeTab === 'positions' && (
              <>
                <Briefcase className="w-5 h-5" />
                {t('nav.positions')}
              </>
            )}
            {activeTab === 'transactions' && (
              <>
                <ArrowLeftRight className="w-5 h-5" />
                {t('nav.transactions')}
              </>
            )}
            {activeTab === 'cashflows' && (
              <>
                <DollarSign className="w-5 h-5" />
                {t('nav.cashflows')}
              </>
            )}
            {activeTab === 'fxconversions' && (
              <>
                <Repeat className="w-5 h-5" />
                {t('nav.fxConversions')}
              </>
            )}
            {activeTab === 'settings' && (
              <>
                <Settings className="w-5 h-5" />
                {t('nav.settings')}
              </>
            )}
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
              onAddPosition={() => {
                setActiveTab('positions')
                setTriggerAddPosition(true)
              }}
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
              onUpdate={loadAllData}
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
              onTransactionsChange={loadAllData}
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
              onCashflowsChange={loadAllData}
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
              onFXConversionsChange={loadAllData}
              currency={settings.currency}
              openAddDialog={triggerAddFXConversion}
              onAddDialogClose={() => setTriggerAddFXConversion(false)}
            />
          </TabsContent>

          <TabsContent value="settings">
            <SettingsPage
              tags={tags}
              onTagsChange={loadAllData}
              onSettingsChange={loadAllData}
              nav={metrics.nav}
              isLoading={isLoading}
            />
          </TabsContent>
        </Tabs>
      </main>

      {/* Footer - Desktop Only */}
      <footer className="hidden md:block bg-white border-t border-gray-200 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex items-center justify-between text-sm text-gray-500">
            <div className="flex items-center gap-6">
              <span className="text-xs text-gray-400">{t('app.version')}</span>
              <span>{t('app.copyright')}</span>
            </div>
            <div className="flex items-center gap-6">
              <a href="#" className="hover:text-primary transition-colors">{t('nav.help')}</a>
              <a href="#" className="hover:text-primary transition-colors">{t('nav.privacy')}</a>
              <a href="#" className="hover:text-primary transition-colors">{t('nav.terms')}</a>
            </div>
          </div>
        </div>
      </footer>

      {/* Import Data Dialog */}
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