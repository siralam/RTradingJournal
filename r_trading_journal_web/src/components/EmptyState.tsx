import { memo } from 'react';
import { Button } from './ds-primitives/button';
import { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}

export const EmptyState = memo(function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
      <div className="rounded-full bg-surface-sunken/50 p-6 mb-4">
        {/* Use element-level opacity instead of text-fg-muted/40 so overlapping SVG strokes don't double-blend */}
        <Icon className="w-12 h-12 text-fg-muted opacity-40" />
      </div>
      <h3 className="text-fg mb-2">{title}</h3>
      <p className="text-fg-muted text-sm max-w-md mb-6">{description}</p>

      {(actionLabel || secondaryActionLabel) && (
        <div className="flex flex-col sm:flex-row gap-3">
          {actionLabel && onAction && (
            <Button
              onClick={onAction}
              className="bg-primary-fill hover:bg-primary-fill-hover"
            >
              {actionLabel}
            </Button>
          )}
          {secondaryActionLabel && onSecondaryAction && (
            <Button onClick={onSecondaryAction} variant="ghost">
              {secondaryActionLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
});
