import {
  ArrowLeftRight,
  Briefcase,
  Code,
  DollarSign,
  Download,
  LayoutDashboard,
  LifeBuoy,
  Map,
  RefreshCw,
  Repeat,
  Settings,
  Upload,
  Wrench,
} from 'lucide-react';

/**
 * How each route heads itself on MOBILE, in one place.
 *
 * The desktop nav bar names the active page, but on mobile the nav is hidden
 * behind a Sheet drawer — so `AuthenticatedLayout` renders a generic heading
 * instead. Some routes lead with a heading of their own, and a second generic
 * one above it reads as a stacked duplicate: visually, and worse for a screen
 * reader, which then announces the page name twice in the wrong order.
 *
 * The label/icon table and the "does this route want the generic heading" rule
 * live together deliberately. They are two halves of ONE decision, and splitting
 * them means a new route can silently get a heading it did not want, or another
 * page's icon and label.
 */
export interface MobileHeadingMeta {
  icon: React.ReactNode;
  labelKey: string;
}

/**
 * Routes that get the generic mobile heading, with what it shows.
 *
 * A route absent from this map gets no heading — which is also what an unknown
 * path gets, since the router redirects those to `/` before the layout renders.
 */
const ROUTE_META: Record<string, MobileHeadingMeta> = {
  '/positions': {
    icon: <Briefcase className="w-5 h-5" />,
    labelKey: 'nav.positions',
  },
  '/cashflows': {
    icon: <DollarSign className="w-5 h-5" />,
    labelKey: 'nav.cashflows',
  },
  '/fx-conversions': {
    icon: <Repeat className="w-5 h-5" />,
    labelKey: 'nav.fxConversions',
  },
  '/import': {
    icon: <Upload className="w-5 h-5" />,
    labelKey: 'nav.importData',
  },
  '/developer-tools': {
    icon: <Code className="w-5 h-5" />,
    labelKey: 'nav.developerTools',
  },
};

/**
 * Routes deliberately left OUT of {@link ROUTE_META}, with the reason. Kept as
 * data rather than a comment so the icon/label each one WOULD have used stays
 * recorded — restoring a heading is then a one-line move between the two maps.
 */
const ROUTES_WITHOUT_GENERIC_HEADING: Record<
  string,
  { meta: MobileHeadingMeta; because: string }
> = {
  // The dashboard shows no page title at any width. Its content (the KPI cards)
  // names itself, the first-run takeover leads with its own headline that a
  // generic title would sit awkwardly above, and the page keeps an `sr-only`
  // h1 so the document outline is intact without a visible duplicate.
  '/': {
    meta: {
      icon: <LayoutDashboard className="w-5 h-5" />,
      labelKey: 'nav.dashboard',
    },
    because: 'shows no page title at any width',
  },
  // Settings owns its own mobile heading (a section picker).
  '/settings': {
    meta: {
      icon: <Settings className="w-5 h-5" />,
      labelKey: 'nav.settings',
    },
    because: 'renders its own section-picker heading',
  },
  // Support leads with its own heading beside the page icon, and a generic
  // one above it would stack two titles.
  '/support': {
    meta: {
      icon: <LifeBuoy className="w-5 h-5" />,
      labelKey: 'nav.support',
    },
    because: 'renders its own heading',
  },
  // The roadmap leads with its own heading beside the page icon, exactly like
  // Support, and a generic one above it would stack two titles.
  '/roadmap': {
    meta: {
      icon: <Map className="w-5 h-5" />,
      labelKey: 'nav.roadmap',
    },
    because: 'renders its own heading',
  },
  // Export leads with its own title and subtitle, and a generic heading
  // above it would stack two titles.
  '/export': {
    meta: {
      icon: <Download className="w-5 h-5" />,
      labelKey: 'nav.exportData',
    },
    because: 'renders its own heading',
  },
  // Tools shows no page title at any width: each tool card names itself, and
  // the page keeps an `sr-only` h1 (like the dashboard).
  '/tools': {
    meta: {
      icon: <Wrench className="w-5 h-5" />,
      labelKey: 'nav.tools',
    },
    because: 'shows no page title at any width',
  },
  // Transactions renders its own mobile title, paired with the sort control.
  '/transactions': {
    meta: {
      icon: <ArrowLeftRight className="w-5 h-5" />,
      labelKey: 'nav.transactions',
    },
    because: 'renders its own title beside the sort control',
  },
  '/broker-sync': {
    meta: {
      icon: <RefreshCw className="w-5 h-5" />,
      labelKey: 'nav.brokerSync',
    },
    because: 'renders its own heading and actions',
  },
};

/**
 * The generic mobile heading for a path, or `null` when the route owns (or
 * deliberately omits) its heading.
 *
 * Sub-paths resolve to their section: `/settings/password` is Settings. The
 * match is on a full path SEGMENT, so `/settings-export` would be its own route
 * rather than silently inheriting Settings' answer.
 */
export function mobileHeadingFor(pathname: string): MobileHeadingMeta | null {
  const section = sectionOf(pathname);
  if (section === null) return null;
  if (section in ROUTES_WITHOUT_GENERIC_HEADING) return null;
  return ROUTE_META[section] ?? null;
}

/** The `/section` a path belongs to; `null` for the root. */
function sectionOf(pathname: string): string | null {
  // `/` is the root, matched exactly — as a prefix it would match everything.
  const trimmed = pathname.replace(/\/+$/, '');
  if (trimmed === '') return '/';
  const firstSegmentEnd = trimmed.indexOf('/', 1);
  return firstSegmentEnd === -1 ? trimmed : trimmed.slice(0, firstSegmentEnd);
}
