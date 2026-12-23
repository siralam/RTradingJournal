import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from './ds-primitives/popover';
import { Sheet, SheetContent, SheetTitle } from './ds-primitives/sheet';
import { BrandMark } from './ds';
import {
  ADD_ACTIONS,
  primaryAddActionForPath,
  secondaryAddActions,
} from './headerAddActions';
import { NotificationBell } from './NotificationBell';
import { useAuthProfile, useUserSettings } from '../hooks';
import { useMasking } from '../masking-context';
import { useThemeToggle } from '../hooks/useThemeToggle';
import {
  LayoutDashboard,
  Briefcase,
  ArrowLeftRight,
  DollarSign,
  Repeat,
  Plus,
  ChevronDown,
  Upload,
  Download,
  User,
  KeyRound,
  Settings,
  Globe,
  LifeBuoy,
  Map,
  LogOut,
  Menu,
  X,
  Code,
  Eye,
  EyeOff,
  Moon,
  Sun,
  RefreshCw,
  Wrench,
} from 'lucide-react';

const IS_DEV = import.meta.env.DEV;

interface AppHeaderProps {
  mobileMenuOpen: boolean;
  onMobileMenuOpenChange: (open: boolean) => void;
  onShowImport: () => void;
  onLogout: () => void;
}

interface TabDef {
  to: string;
  end?: boolean;
  labelKey: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TABS: TabDef[] = [
  { to: '/', end: true, labelKey: 'nav.dashboard', icon: LayoutDashboard },
  { to: '/positions', labelKey: 'nav.positions', icon: Briefcase },
  {
    to: '/transactions',
    labelKey: 'nav.transactions',
    icon: ArrowLeftRight,
  },
  { to: '/cashflows', labelKey: 'nav.cashflows', icon: DollarSign },
  { to: '/fx-conversions', labelKey: 'nav.fxConversions', icon: Repeat },
  { to: '/broker-sync', labelKey: 'nav.brokerSync', icon: RefreshCw },
];

function Brand() {
  const { t } = useTranslation();
  const name = t('app.portfolioName');
  return (
    <Link
      to="/"
      aria-label={name || 'Home'}
      className="flex items-center gap-2 shrink-0 hover:opacity-80 transition-opacity"
    >
      <BrandMark />
      <span className="font-bold text-base tracking-tight text-fg whitespace-nowrap">
        {name}
      </span>
    </Link>
  );
}

// ── Desktop tabs ────────────────────────────────────────────────────────────

function DesktopTabs() {
  const { t } = useTranslation();
  return (
    <nav className="flex items-center -ml-2.5 xl:ml-0" role="tablist">
      {TABS.map(({ to, end, labelKey, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            `relative inline-flex items-center gap-1.5 px-2.5 py-2.5 xl:py-4 text-sm whitespace-nowrap shrink-0 transition-colors ${
              isActive
                ? 'font-semibold text-fg'
                : 'font-medium text-fg-muted hover:text-fg'
            }`
          }
        >
          {({ isActive }) => (
            <>
              {/* Icons show on the spacious second row (1024-1279px) and on
                  wide single-row viewports (>=1420px), staying hidden at
                  768-1023px and 1280-1419px so all six labels fit comfortably. */}
              <Icon className="hidden lg:block xl:hidden min-[1420px]:block w-[15px] h-[15px] shrink-0" />
              <span>{t(labelKey)}</span>
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute left-2.5 right-2.5 bottom-0 h-0.5 bg-primary rounded-full"
                />
              )}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

// ── Amount-masking toggle ───────────────────────────────────────────────────

function MaskToggle() {
  const { t } = useTranslation();
  const { masked, toggleMasked } = useMasking();
  return (
    <button
      type="button"
      aria-label={t(masked ? 'header.showAmounts' : 'header.maskAmounts')}
      aria-pressed={masked}
      title={t(masked ? 'header.showAmounts' : 'header.maskAmounts')}
      onClick={toggleMasked}
      className={`inline-flex items-center justify-center w-9 h-9 rounded-lg border border-border bg-surface transition-colors hover:bg-surface-sunken ${
        masked
          ? 'text-primary hover:text-primary'
          : 'text-fg-muted hover:text-fg'
      }`}
    >
      {masked ? (
        <EyeOff className="w-[18px] h-[18px]" />
      ) : (
        <Eye className="w-[18px] h-[18px]" />
      )}
    </button>
  );
}

function ToolsButton() {
  const { t } = useTranslation();
  const label = t('nav.tools');
  return (
    <NavLink
      to="/tools"
      aria-label={label}
      title={label}
      className={({ isActive }) =>
        `inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors ${
          isActive
            ? 'border-primary/40 bg-primary-soft text-primary'
            : 'border-border bg-surface text-fg-muted hover:bg-surface-sunken hover:text-fg'
        }`
      }
    >
      <Wrench className="w-[18px] h-[18px]" />
    </NavLink>
  );
}

// ── "+ New" split button ────────────────────────────────────────────────────

interface NewMenuProps {
  onShowImport: () => void;
}

function NewMenu({ onShowImport }: NewMenuProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const groupLabelId = useId();

  const primaryId = primaryAddActionForPath(pathname);
  const primary = ADD_ACTIONS[primaryId];

  const items = [
    ...secondaryAddActions(primaryId).map((action) => ({
      id: action.id,
      label: t(action.labelKey),
      icon: action.icon,
      onClick: () => navigate(action.path),
    })),
    {
      id: 'import',
      label: t('nav.importData'),
      icon: Upload,
      onClick: onShowImport,
    },
    {
      id: 'export',
      label: t('nav.exportData'),
      icon: Download,
      onClick: () => navigate('/export'),
    },
  ];

  return (
    <div role="group" aria-labelledby={groupLabelId} className="inline-flex">
      <span id={groupLabelId} className="sr-only">
        {t(primary.labelKey)}
      </span>
      <button
        type="button"
        onClick={() => navigate(primary.path)}
        className="inline-flex items-center gap-1.5 h-9 pl-3 pr-3 rounded-l-lg bg-primary-fill text-primary-fg text-sm font-semibold whitespace-nowrap hover:bg-primary-fill-hover transition-colors"
      >
        <Plus className="w-4 h-4" />
        <span>{t(primary.labelKey)}</span>
      </button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t('header.moreActions')}
            className="inline-flex items-center justify-center h-9 w-8 rounded-r-lg bg-primary-fill text-primary-fg hover:bg-primary-fill-hover transition-colors border-l border-primary-fill-hover"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className="w-56 p-1">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-fg hover:bg-surface-sunken transition-colors"
            >
              <it.icon className="w-4 h-4 text-fg-muted" />
              <span>{it.label}</span>
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}

// ── Avatar / member menu ────────────────────────────────────────────────────

interface MemberMenuProps {
  onLogout: () => void;
}

function MemberMenu({ onLogout }: MemberMenuProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // useUserSettings is already populated by AuthenticatedLayout; useAuthProfile
  // is fetched on first settings-panel visit, so the first menu open from a
  // fresh session may trigger a request — the identity block hides until then.
  const settingsQuery = useUserSettings();
  const profileQuery = useAuthProfile();
  const { theme, toggleTheme } = useThemeToggle();
  const isDark = theme === 'dark';

  const close = () => setOpen(false);
  const go = (to: string) => {
    close();
    navigate(to);
  };

  // Shortcuts surface the high-frequency settings panels directly. "Other
  // settings" deep-links to /settings (which redirects to whichever panel is
  // first in the sections registry) for everything else.
  const items: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
    {
      id: 'pw',
      label: t('header.changePassword'),
      icon: KeyRound,
      onClick: () => go('/settings/password'),
    },
    {
      id: 'currency',
      label: t('settings.navCurrency'),
      icon: DollarSign,
      onClick: () => go('/settings/currency'),
    },
    {
      id: 'language',
      label: t('settings.navLanguage'),
      icon: Globe,
      onClick: () => go('/settings/language'),
    },
    {
      id: 'settings',
      label: t('header.otherSettings'),
      icon: Settings,
      onClick: () => go('/settings'),
    },
    {
      id: 'theme',
      label: t(isDark ? 'header.switchToLightMode' : 'header.switchToDarkMode'),
      icon: isDark ? Sun : Moon,
      onClick: () => {
        close();
        toggleTheme();
      },
    },
    // Roadmap and Support close the menu together: neither is a setting, so
    // they sit after the settings run rather than interrupting it.
    {
      id: 'roadmap',
      label: t('nav.roadmap'),
      icon: Map,
      onClick: () => go('/roadmap'),
    },
    {
      id: 'support',
      label: t('nav.support'),
      icon: LifeBuoy,
      onClick: () => go('/support'),
    },
    ...(IS_DEV
      ? [
          {
            id: 'developer-tools',
            label: t('header.developerTools'),
            icon: Code,
            onClick: () => go('/developer-tools'),
          },
        ]
      : []),
  ];

  const displayName = settingsQuery.data?.displayName;
  const email = profileQuery.data?.email;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('header.accountMenu')}
          className={`inline-flex items-center justify-center w-9 h-9 rounded-full border border-border bg-surface text-fg-muted hover:text-fg transition-shadow ${
            open ? 'shadow-[0_0_0_3px_var(--color-primary-soft)]' : ''
          }`}
        >
          <User className="w-[18px] h-[18px]" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-64 p-1">
        <div className="px-2.5 py-2 flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full border border-border flex items-center justify-center text-fg-muted shrink-0">
            <User className="w-[18px] h-[18px]" />
          </div>
          <div className="min-w-0 flex-1">
            {displayName ? (
              <div className="text-sm font-medium text-fg truncate">
                {displayName}
              </div>
            ) : (
              <div className="h-4 w-24 rounded bg-surface-sunken animate-pulse" />
            )}
            {email ? (
              <div className="text-xs text-fg-muted truncate">{email}</div>
            ) : (
              <div className="mt-1 h-3 w-32 rounded bg-surface-sunken animate-pulse" />
            )}
          </div>
        </div>
        <div className="h-px bg-border my-1" />
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            onClick={it.onClick}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-fg hover:bg-surface-sunken transition-colors"
          >
            <it.icon className="w-4 h-4 text-fg-muted" />
            <span className="flex-1 text-left">{it.label}</span>
          </button>
        ))}
        <div className="h-px bg-border my-1" />
        <button
          type="button"
          onClick={() => {
            close();
            onLogout();
          }}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-destructive hover:bg-destructive-soft transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>{t('auth.signOut')}</span>
        </button>
      </PopoverContent>
    </Popover>
  );
}

// ── Mobile drawer ───────────────────────────────────────────────────────────

interface MobileDrawerProps {
  id?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onShowImport: () => void;
  onLogout: () => void;
}

function DrawerSection({
  label,
  children,
}: {
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-border px-4 py-4 last:border-b-0">
      {label && (
        <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted mb-2">
          {label}
        </div>
      )}
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

const DRAWER_ITEM_BASE =
  'w-full flex items-center gap-3 px-2.5 py-2.5 rounded-md text-sm transition-colors';

function drawerItemClass({
  active,
  danger,
}: {
  active?: boolean;
  danger?: boolean;
}) {
  if (danger)
    return `${DRAWER_ITEM_BASE} text-destructive hover:bg-destructive-soft`;
  if (active)
    return `${DRAWER_ITEM_BASE} bg-primary-soft text-primary font-semibold`;
  return `${DRAWER_ITEM_BASE} text-fg hover:bg-surface-sunken`;
}

function DrawerItem({
  icon: Icon,
  label,
  onClick,
  active,
  danger,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={drawerItemClass({ active, danger })}
    >
      <Icon className="w-[17px] h-[17px] shrink-0" />
      <span className="flex-1 text-left">{label}</span>
    </button>
  );
}

function DrawerNavLink({
  to,
  end,
  icon: Icon,
  label,
  onNavigate,
}: {
  to: string;
  end?: boolean;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onNavigate: () => void;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) => drawerItemClass({ active: isActive })}
    >
      <Icon className="w-[17px] h-[17px] shrink-0" />
      <span className="flex-1 text-left">{label}</span>
    </NavLink>
  );
}

function MobileDrawer({
  id,
  open,
  onOpenChange,
  onShowImport,
  onLogout,
}: MobileDrawerProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { theme, toggleTheme } = useThemeToggle();
  const isDark = theme === 'dark';

  const primaryId = primaryAddActionForPath(pathname);
  const primary = ADD_ACTIONS[primaryId];

  const close = () => onOpenChange(false);

  const go = (path: string) => {
    close();
    navigate(path);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        id={id}
        side="right"
        className="w-[86%] max-w-[320px] p-0 flex flex-col gap-0 [&>button.absolute]:hidden"
      >
        <SheetTitle className="sr-only">{t('header.openMenu')}</SheetTitle>
        <div className="flex items-center justify-between px-4 py-4 border-b border-border">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full border border-border flex items-center justify-center text-fg-muted shrink-0">
              <User className="w-[18px] h-[18px]" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-fg">
                {t('header.account')}
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label={t('header.closeMenu')}
            onClick={close}
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-border bg-surface text-fg-muted hover:text-fg transition-colors"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1">
          <DrawerSection>
            <button
              type="button"
              onClick={() => go(primary.path)}
              className="w-full inline-flex items-center justify-center gap-2 h-10 rounded-lg bg-primary-fill text-primary-fg text-sm font-semibold hover:bg-primary-fill-hover transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{t(primary.labelKey)}</span>
            </button>
          </DrawerSection>

          <DrawerSection label={t('header.navigate')}>
            {TABS.map(({ to, end, labelKey, icon }) => (
              <DrawerNavLink
                key={to}
                to={to}
                end={end}
                icon={icon}
                label={t(labelKey)}
                onNavigate={close}
              />
            ))}
            <DrawerNavLink
              to="/tools"
              icon={Wrench}
              label={t('nav.tools')}
              onNavigate={close}
            />
          </DrawerSection>

          <DrawerSection label={t('header.addMore')}>
            {secondaryAddActions(primaryId).map((action) => (
              <DrawerItem
                key={action.id}
                icon={action.icon}
                label={t(action.labelKey)}
                onClick={() => go(action.path)}
              />
            ))}
            <DrawerItem
              icon={Upload}
              label={t('nav.importData')}
              onClick={() => {
                close();
                onShowImport();
              }}
            />
            <DrawerItem
              icon={Download}
              label={t('nav.exportData')}
              onClick={() => go('/export')}
            />
          </DrawerSection>

          <DrawerSection label={t('header.account')}>
            <DrawerItem
              icon={KeyRound}
              label={t('header.changePassword')}
              onClick={() => go('/settings/password')}
            />
            <DrawerItem
              icon={DollarSign}
              label={t('settings.navCurrency')}
              onClick={() => go('/settings/currency')}
            />
            <DrawerItem
              icon={Globe}
              label={t('settings.navLanguage')}
              onClick={() => go('/settings/language')}
            />
            <DrawerItem
              icon={Settings}
              label={t('header.otherSettings')}
              onClick={() => go('/settings')}
            />
            <DrawerItem
              icon={isDark ? Sun : Moon}
              label={t(
                isDark ? 'header.switchToLightMode' : 'header.switchToDarkMode',
              )}
              onClick={() => {
                close();
                toggleTheme();
              }}
            />
            {/* These two close the Account run, matching the desktop member
                menu — neither is a setting, so they follow the settings
                rather than interrupting them. */}
            <DrawerItem
              icon={Map}
              label={t('nav.roadmap')}
              onClick={() => go('/roadmap')}
            />
            <DrawerItem
              icon={LifeBuoy}
              label={t('nav.support')}
              onClick={() => go('/support')}
            />
            {IS_DEV && (
              <DrawerItem
                icon={Code}
                label={t('header.developerTools')}
                onClick={() => go('/developer-tools')}
              />
            )}
            <DrawerItem
              icon={LogOut}
              label={t('auth.signOut')}
              danger
              onClick={() => {
                close();
                onLogout();
              }}
            />
          </DrawerSection>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ── Header ──────────────────────────────────────────────────────────────────

export function AppHeader({
  mobileMenuOpen,
  onMobileMenuOpenChange,
  onShowImport,
  onLogout,
}: AppHeaderProps) {
  const { t } = useTranslation();
  const drawerId = useId();

  return (
    <header className="sticky top-0 z-40 bg-surface border-b border-border">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8">
        {/* Mobile: brand + hamburger */}
        <div className="flex md:hidden items-center justify-between h-14 gap-3">
          <Brand />
          <div className="flex items-center gap-2">
            <MaskToggle />
            <ToolsButton />
            <NotificationBell />
            <button
              type="button"
              aria-label={
                mobileMenuOpen ? t('header.closeMenu') : t('header.openMenu')
              }
              aria-expanded={mobileMenuOpen}
              aria-controls={drawerId}
              onClick={() => onMobileMenuOpenChange(!mobileMenuOpen)}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-border text-fg hover:bg-surface-sunken transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
          <MobileDrawer
            id={drawerId}
            open={mobileMenuOpen}
            onOpenChange={onMobileMenuOpenChange}
            onShowImport={onShowImport}
            onLogout={onLogout}
          />
        </div>

        {/* Desktop (>= md):
            - md..xl (768-1279px): two-row header so tabs never overlap actions.
            - xl+ (>= 1280px): single 64px row. */}
        <div className="hidden md:flex md:flex-wrap xl:flex-nowrap items-center justify-between gap-x-4 xl:h-16">
          <div className="order-1 flex items-center h-14 xl:h-16 shrink-0">
            <Brand />
          </div>
          <div className="order-3 xl:order-2 w-full xl:w-auto xl:flex-1 min-w-0 border-t border-border/60 xl:border-t-0 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 xl:mx-0 xl:px-0 overflow-x-auto">
            <DesktopTabs />
          </div>
          <div className="order-2 xl:order-3 flex items-center gap-2 h-14 xl:h-16 shrink-0">
            <NewMenu onShowImport={onShowImport} />
            <MaskToggle />
            <ToolsButton />
            <NotificationBell />
            <MemberMenu onLogout={onLogout} />
          </div>
        </div>
      </div>
    </header>
  );
}
