import { lazyPage } from './lazyPage';
import {
  loadBrokerSyncPage,
  loadCashflowsPage,
  loadCorePages,
  loadDeveloperToolsPage,
  loadExportPage,
  loadFxConversionsPage,
  loadImportPage,
  loadLandingPage,
  loadLegalPage,
  loadRoadmapPage,
  loadSettingsPages,
  loadSupportPage,
  loadToolsPage,
  loadTransactionsPage,
} from './pageLoaders';

// The router's pages. Each one's code is downloaded when it is first needed
// (see `pageLoaders.ts`); importing this file downloads none of them.

export const LandingPage = lazyPage(loadLandingPage, (m) => m.LandingPage);
export const LegalPage = lazyPage(loadLegalPage, (m) => m.LegalPage);

export const DashboardPage = lazyPage(loadCorePages, (m) => m.DashboardPage);
export const PositionsPage = lazyPage(loadCorePages, (m) => m.PositionsPage);

export const TransactionsPage = lazyPage(
  loadTransactionsPage,
  (m) => m.TransactionsPage,
);
export const CashflowsPage = lazyPage(
  loadCashflowsPage,
  (m) => m.CashflowsPage,
);
export const FXConversionsPage = lazyPage(
  loadFxConversionsPage,
  (m) => m.FXConversionsPage,
);
export const BrokerSyncPage = lazyPage(
  loadBrokerSyncPage,
  (m) => m.BrokerSyncPage,
);
export const ImportPage = lazyPage(loadImportPage, (m) => m.ImportPage);
export const ExportPage = lazyPage(loadExportPage, (m) => m.ExportPage);
export const RoadmapPage = lazyPage(loadRoadmapPage, (m) => m.RoadmapPage);
export const SupportPage = lazyPage(loadSupportPage, (m) => m.SupportPage);
export const ToolsPage = lazyPage(loadToolsPage, (m) => m.ToolsPage);

export const SettingsPage = lazyPage(loadSettingsPages, (m) => m.SettingsPage);
export const ProfilePanel = lazyPage(loadSettingsPages, (m) => m.ProfilePanel);
export const PasswordPanel = lazyPage(
  loadSettingsPages,
  (m) => m.PasswordPanel,
);
export const ConnectionsPanel = lazyPage(
  loadSettingsPages,
  (m) => m.ConnectionsPanel,
);
export const CurrencyPanel = lazyPage(
  loadSettingsPages,
  (m) => m.CurrencyPanel,
);
export const RUnitPanel = lazyPage(loadSettingsPages, (m) => m.RUnitPanel);
export const LanguagePanel = lazyPage(
  loadSettingsPages,
  (m) => m.LanguagePanel,
);
export const DisplayPanel = lazyPage(loadSettingsPages, (m) => m.DisplayPanel);
export const TimezonePanel = lazyPage(
  loadSettingsPages,
  (m) => m.TimezonePanel,
);

/** Dev only (`null` in a production build). */
export const DeveloperToolsPage = loadDeveloperToolsPage
  ? lazyPage(loadDeveloperToolsPage, (m) => m.DeveloperToolsPage)
  : null;
