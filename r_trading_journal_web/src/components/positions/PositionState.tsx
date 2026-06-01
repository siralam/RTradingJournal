import type { ReactNode } from 'react';
import { Button } from '../ds-primitives/button';
import { cn } from '../ds-primitives/utils';

export type PositionStateVariant = 'empty' | 'error' | 'nomatch';

export interface PositionStateAction {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  variant?: 'primary' | 'ghost';
}

interface PositionStateProps {
  variant: PositionStateVariant;
  /** Figure icon (caller passes the lucide element; open vs closed differ). */
  icon: ReactNode;
  title: string;
  description: string;
  /** Drop the card chrome when rendered inside a desktop table cell. */
  inTable?: boolean;
  action?: PositionStateAction;
}

// The figure tint is the only thing the variant drives; copy + icon + action
// come from the caller so one component serves both open and closed screens.
const FIGURE_TONE: Record<PositionStateVariant, string> = {
  empty: 'ds-pstate-figure--brand',
  error: 'ds-pstate-figure--error',
  nomatch: '',
};

/**
 * Shared placeholder for the positions screens: empty / error / no-match.
 * Renders centered inside a card, or chrome-less when `inTable` (the table is
 * already the card). See the design's `position-states.jsx` / `.pstate` CSS.
 */
export function PositionState({
  variant,
  icon,
  title,
  description,
  inTable,
  action,
}: PositionStateProps) {
  return (
    <div className={cn('ds-pstate', inTable && 'ds-pstate--in-table')}>
      <div className={cn('ds-pstate-figure', FIGURE_TONE[variant])}>{icon}</div>
      <div className="ds-pstate-title">{title}</div>
      <div className="ds-pstate-sub">{description}</div>
      {action && (
        <div className="ds-pstate-actions">
          <Button
            variant={action.variant ?? 'primary'}
            size="sm"
            className="gap-1.5"
            onClick={action.onClick}
          >
            {action.icon}
            {action.label}
          </Button>
        </div>
      )}
    </div>
  );
}
