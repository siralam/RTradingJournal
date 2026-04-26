import { useTranslation } from 'react-i18next';
import { NavLink, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Sheet, SheetContent, SheetTrigger } from './ui/sheet';
import {
  TrendingUp,
  LayoutDashboard,
  ArrowLeftRight,
  Briefcase,
  Settings,
  LogOut,
  DollarSign,
  Menu,
  Repeat,
  Upload,
} from 'lucide-react';

const expandableVariants = {
  collapsed: { width: 36 },
  expanded: { width: 'auto' as const },
};

const labelVariants = {
  collapsed: { opacity: 0, width: 0 },
  expanded: { opacity: 1, width: 'auto' as const },
};

const transitionConfig = { duration: 0.2, ease: 'easeInOut' as const };
const labelTransition = { duration: 0.2 };

interface AppHeaderProps {
  currency: string;
  mobileMenuOpen: boolean;
  onMobileMenuOpenChange: (open: boolean) => void;
  onShowImport: () => void;
  onLogout: () => void;
}

interface ExpandableActionButtonProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}

function ExpandableActionButton({
  icon,
  label,
  onClick,
}: ExpandableActionButtonProps) {
  return (
    <motion.button
      whileHover="expanded"
      initial="collapsed"
      onClick={onClick}
      className="flex items-center overflow-hidden rounded-md border border-gray-300 bg-white hover:border-primary hover:bg-primary/5 transition-colors"
    >
      <motion.div
        variants={expandableVariants}
        transition={transitionConfig}
        className="flex items-center h-9"
      >
        <div className="flex items-center justify-center w-9 flex-shrink-0">
          {icon}
        </div>
        <motion.span
          variants={labelVariants}
          transition={labelTransition}
          className="pr-3 whitespace-nowrap text-sm text-foreground"
        >
          {label}
        </motion.span>
      </motion.div>
    </motion.button>
  );
}

interface MobileNavLinkProps {
  to: string;
  end?: boolean;
  icon: React.ReactNode;
  label: string;
  onNavigate: () => void;
}

function MobileNavLink({
  to,
  end,
  icon,
  label,
  onNavigate,
}: MobileNavLinkProps) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
          isActive
            ? 'bg-primary/10 text-primary'
            : 'text-foreground hover:bg-accent'
        }`
      }
    >
      {icon}
      <span>{label}</span>
    </NavLink>
  );
}

const NAV_LINK_CLASS =
  'inline-flex items-center justify-center whitespace-nowrap rounded-none px-4 py-1.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 border-b-2';

function navLinkClassName({ isActive }: { isActive: boolean }) {
  return `${NAV_LINK_CLASS} ${isActive ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`;
}

export function AppHeader({
  currency,
  mobileMenuOpen,
  onMobileMenuOpenChange,
  onShowImport,
  onLogout,
}: AppHeaderProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const closeMobileMenu = () => onMobileMenuOpenChange(false);

  return (
    <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Top Header Bar */}
        <div className="flex justify-between items-center h-16">
          {/* Mobile Navigation Menu */}
          <Sheet open={mobileMenuOpen} onOpenChange={onMobileMenuOpenChange}>
            <SheetTrigger asChild className="md:hidden">
              <Button variant="ghost" size="icon">
                <Menu className="w-5 h-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0">
              <div className="flex flex-col h-full">
                <div className="p-6 border-b">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-6 h-6 text-primary" />
                    <h2 className="text-lg text-foreground">
                      {t('app.portfolioName')}
                    </h2>
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">
                    {t('common.currency')}: {currency}
                  </p>
                </div>

                <div className="flex-1 py-4 px-3">
                  <nav className="space-y-1">
                    <MobileNavLink
                      to="/"
                      end
                      icon={<LayoutDashboard className="w-5 h-5" />}
                      label={t('nav.dashboard')}
                      onNavigate={closeMobileMenu}
                    />
                    <MobileNavLink
                      to="/positions"
                      icon={<Briefcase className="w-5 h-5" />}
                      label={t('nav.positions')}
                      onNavigate={closeMobileMenu}
                    />
                    <MobileNavLink
                      to="/transactions"
                      icon={<ArrowLeftRight className="w-5 h-5" />}
                      label={t('nav.transactions')}
                      onNavigate={closeMobileMenu}
                    />
                    <MobileNavLink
                      to="/cashflows"
                      icon={<DollarSign className="w-5 h-5" />}
                      label={t('nav.cashflows')}
                      onNavigate={closeMobileMenu}
                    />
                    <MobileNavLink
                      to="/fx-conversions"
                      icon={<Repeat className="w-5 h-5" />}
                      label={t('nav.fxConversions')}
                      onNavigate={closeMobileMenu}
                    />
                    <MobileNavLink
                      to="/settings"
                      icon={<Settings className="w-5 h-5" />}
                      label={t('nav.settings')}
                      onNavigate={closeMobileMenu}
                    />

                    <div className="pt-3 mt-1 border-t">
                      <button
                        onClick={() => {
                          onShowImport();
                          closeMobileMenu();
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-foreground hover:bg-accent transition-colors"
                      >
                        <Upload className="w-5 h-5" />
                        <span>{t('nav.importData')}</span>
                      </button>
                    </div>
                  </nav>
                </div>

                <div className="p-4 border-t space-y-3">
                  <button
                    onClick={() => {
                      onLogout();
                      closeMobileMenu();
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-foreground hover:bg-accent transition-colors"
                  >
                    <LogOut className="w-5 h-5" />
                    <span>{t('auth.signOut')}</span>
                  </button>

                  <div className="pt-2 border-t space-y-2">
                    <div className="flex items-center justify-center gap-4 text-xs text-muted-foreground">
                      <a
                        href="#"
                        className="hover:text-primary transition-colors"
                      >
                        {t('nav.help')}
                      </a>
                      <span>•</span>
                      <a
                        href="#"
                        className="hover:text-primary transition-colors"
                      >
                        {t('nav.privacy')}
                      </a>
                      <span>•</span>
                      <a
                        href="#"
                        className="hover:text-primary transition-colors"
                      >
                        {t('nav.terms')}
                      </a>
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
            onClick={() => navigate('/')}
            className="flex items-center gap-2 md:gap-3 hover:opacity-80 transition-opacity"
          >
            <TrendingUp className="w-6 h-6 md:w-8 md:h-8 text-primary" />
            <div>
              <h1 className="text-primary text-lg md:text-2xl">
                {t('app.portfolioName')}
              </h1>
            </div>
            <Badge variant="outline" className="text-xs hidden sm:inline-flex">
              {currency}
            </Badge>
          </button>

          {/* Desktop Actions */}
          <div className="hidden md:flex items-center gap-2">
            <ExpandableActionButton
              icon={<Briefcase className="w-4 h-4 text-primary" />}
              label={t('actions.addPosition')}
              onClick={() => navigate('/positions?action=add')}
            />
            <ExpandableActionButton
              icon={<ArrowLeftRight className="w-4 h-4 text-primary" />}
              label={t('actions.addTransaction')}
              onClick={() => navigate('/transactions?action=add')}
            />
            <ExpandableActionButton
              icon={<DollarSign className="w-4 h-4 text-primary" />}
              label={t('actions.addCashflow')}
              onClick={() => navigate('/cashflows?action=add')}
            />
            <ExpandableActionButton
              icon={<Repeat className="w-4 h-4 text-primary" />}
              label={t('actions.addFXConversion')}
              onClick={() => navigate('/fx-conversions?action=add')}
            />

            <div className="w-px h-6 bg-gray-300" />

            <ExpandableActionButton
              icon={<Upload className="w-4 h-4 text-primary" />}
              label={t('nav.importData')}
              onClick={onShowImport}
            />

            <div className="w-px h-6 bg-gray-300" />

            <Button
              variant="ghost"
              onClick={onLogout}
              size="sm"
              className="text-muted-foreground hover:text-foreground"
            >
              <LogOut className="w-4 h-4 mr-2" />
              {t('auth.signOut')}
            </Button>
          </div>
        </div>

        {/* Desktop Navigation */}
        <nav className="hidden md:flex h-12 items-center gap-0">
          <NavLink to="/" end className={navLinkClassName}>
            <LayoutDashboard className="w-4 h-4 mr-2" />
            {t('nav.dashboard')}
          </NavLink>
          <NavLink to="/positions" className={navLinkClassName}>
            <Briefcase className="w-4 h-4 mr-2" />
            {t('nav.positions')}
          </NavLink>
          <NavLink to="/transactions" className={navLinkClassName}>
            <ArrowLeftRight className="w-4 h-4 mr-2" />
            {t('nav.transactions')}
          </NavLink>
          <NavLink to="/cashflows" className={navLinkClassName}>
            <DollarSign className="w-4 h-4 mr-2" />
            {t('nav.cashflows')}
          </NavLink>
          <NavLink to="/fx-conversions" className={navLinkClassName}>
            <Repeat className="w-4 h-4 mr-2" />
            {t('nav.fxConversions')}
          </NavLink>
          <NavLink to="/settings" className={navLinkClassName}>
            <Settings className="w-4 h-4 mr-2" />
            {t('nav.settings')}
          </NavLink>
        </nav>
      </div>
    </header>
  );
}
