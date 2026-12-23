import { useId } from 'react';
import { cn } from '@/components/ds-primitives/utils';

export type BrokerProviderId = 'IBKR';

export interface IbkrMarkProps {
  size?: number;
  className?: string;
}

/**
 * Official Interactive Brokers geometric brand mark.
 * Uses raw brand hex values rather than semantic theme tokens so the logo
 * stays true to IBKR's identity and unaffected by user price-direction colors.
 */
export function IbkrMark({ size = 24, className }: IbkrMarkProps) {
  const uid = useId();
  const gradId = `ibkr-grad-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient
          id={gradId}
          x1="29.3"
          y1="49"
          x2="0.9"
          y2="49"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#D81222" />
          <stop offset="1" stopColor="#960B1A" />
        </linearGradient>
      </defs>
      <g transform="translate(17.1 3.7) scale(0.88)">
        <polygon
          points="0.9,64.6 0.9,33.4 29.3,64.6"
          fill={`url(#${gradId})`}
        />
        <circle cx="25.3" cy="41" r="8.5" fill="#D81222" />
        <polygon points="0.9,33.4 0.9,64.6 29.3,0.5" fill="#D81222" />
      </g>
    </svg>
  );
}

const BADGE_SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-10 h-10 rounded-xl',
  lg: 'w-12 h-12 rounded-xl',
};

const MARK_SIZES: Record<'sm' | 'md' | 'lg', number> = {
  sm: 18,
  md: 24,
  lg: 28,
};

export interface BrokerBadgeProps {
  provider: BrokerProviderId;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function BrokerBadge({
  provider,
  size = 'md',
  className,
}: BrokerBadgeProps) {
  return (
    <span
      className={cn(
        'bg-white border border-border/80 shadow-xs inline-flex items-center justify-center shrink-0',
        BADGE_SIZE_CLASSES[size],
        className,
      )}
    >
      {provider === 'IBKR' && <IbkrMark size={MARK_SIZES[size]} />}
    </span>
  );
}
