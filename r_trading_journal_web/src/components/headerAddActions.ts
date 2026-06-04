import type { ComponentType } from 'react';
import { Briefcase, DollarSign, Repeat } from 'lucide-react';

// ── Header "+ New" primary-action rule ────────────────────────────────────────
// The header CTA's primary action follows the page being viewed (Add Cashflow on
// /cashflows, Add FX Conversion on /fx-conversions, Add Position everywhere else).
// Whatever action is NOT primary drops into the expanded menu, with Add Position
// always pinned to the top. This single rule is shared by the desktop split-button
// and the mobile drawer (both in AppHeader.tsx) so they can never diverge.

export type AddActionId = 'position' | 'cashflow' | 'fx';

export interface AddAction {
  id: AddActionId;
  labelKey: string;
  icon: ComponentType<{ className?: string }>;
  path: string;
}

export const ADD_ACTIONS: Record<AddActionId, AddAction> = {
  position: {
    id: 'position',
    labelKey: 'actions.addPosition',
    icon: Briefcase,
    path: '/positions?action=add',
  },
  cashflow: {
    id: 'cashflow',
    labelKey: 'actions.addCashflow',
    icon: DollarSign,
    path: '/cashflows?action=add',
  },
  fx: {
    id: 'fx',
    labelKey: 'actions.addFXConversion',
    icon: Repeat,
    path: '/fx-conversions?action=add',
  },
};

// Canonical display order, with 'position' first so it stays pinned to the top
// of the expanded menu whenever it is not the current primary action.
const ADD_ACTION_ORDER: AddActionId[] = ['position', 'cashflow', 'fx'];

export function primaryAddActionForPath(pathname: string): AddActionId {
  if (pathname.startsWith('/cashflows')) return 'cashflow';
  if (pathname.startsWith('/fx-conversions')) return 'fx';
  return 'position';
}

// The add actions NOT chosen as primary, in canonical display order.
export function secondaryAddActions(primary: AddActionId): AddAction[] {
  return ADD_ACTION_ORDER.filter((id) => id !== primary).map(
    (id) => ADD_ACTIONS[id],
  );
}
