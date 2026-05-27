import {
  User,
  KeyRound,
  Plug,
  DollarSign,
  Flag,
  TrendingUp,
  Globe,
  Clock,
  type LucideIcon,
} from 'lucide-react';

export type SettingsSectionId =
  | 'profile'
  | 'password'
  | 'connections'
  | 'currency'
  | 'r-unit'
  | 'performance'
  | 'language'
  | 'timezone';

export interface SettingsSection {
  id: SettingsSectionId;
  /** i18n key for the side-nav label. */
  labelKey: string;
  icon: LucideIcon;
  /** Path segment under `/settings`. */
  path: string;
}

export interface SettingsSectionGroup {
  /** i18n key for the side-nav group label. */
  labelKey: string;
  items: SettingsSection[];
}

export const SETTINGS_SECTIONS: SettingsSectionGroup[] = [
  {
    labelKey: 'settings.groupAccount',
    items: [
      {
        id: 'profile',
        labelKey: 'settings.navProfile',
        icon: User,
        path: 'profile',
      },
      {
        id: 'password',
        labelKey: 'settings.navPassword',
        icon: KeyRound,
        path: 'password',
      },
      {
        id: 'connections',
        labelKey: 'settings.navConnections',
        icon: Plug,
        path: 'connections',
      },
    ],
  },
  {
    labelKey: 'settings.groupTrading',
    items: [
      {
        id: 'currency',
        labelKey: 'settings.navCurrency',
        icon: DollarSign,
        path: 'currency',
      },
      {
        id: 'r-unit',
        labelKey: 'settings.navRUnit',
        icon: Flag,
        path: 'r-unit',
      },
      {
        id: 'performance',
        labelKey: 'settings.navPerformance',
        icon: TrendingUp,
        path: 'performance',
      },
    ],
  },
  {
    labelKey: 'settings.groupApp',
    items: [
      {
        id: 'language',
        labelKey: 'settings.navLanguage',
        icon: Globe,
        path: 'language',
      },
      {
        id: 'timezone',
        labelKey: 'settings.navTimezone',
        icon: Clock,
        path: 'timezone',
      },
    ],
  },
];

export function findSettingsSectionByPath(
  path: string | undefined,
): SettingsSection | undefined {
  if (!path) return undefined;
  for (const group of SETTINGS_SECTIONS) {
    const hit = group.items.find((it) => it.path === path);
    if (hit) return hit;
  }
  return undefined;
}
