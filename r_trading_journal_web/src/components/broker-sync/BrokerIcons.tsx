import { useId } from 'react';
import { cn } from '@/components/ds-primitives/utils';

export type BrokerProviderId = 'IBKR' | 'FUTU';

export interface BrokerMarkProps {
  size?: number;
  className?: string;
}

export type IbkrMarkProps = BrokerMarkProps;

/**
 * Official Interactive Brokers geometric brand mark.
 * Uses raw brand hex values rather than semantic theme tokens so the logo
 * stays true to IBKR's identity and unaffected by user price-direction colors.
 */
export function IbkrMark({ size = 24, className }: BrokerMarkProps) {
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

/**
 * Official Futubull circular orange bull mark (from open.futunn.com/logo-light-en.svg).
 * Uses raw brand hex values rather than semantic theme tokens so the logo
 * stays unaffected by user theme or price-direction colors.
 */
export function FutuMark({ size = 24, className }: BrokerMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="11.8" fill="#FFFFFF" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M22.6105 13.3646C23.1802 11.2838 22.8135 9.0581 21.608 7.26947L21.5103 7.12463L21.5331 7.30316C21.7023 8.62695 21.5107 9.97137 20.9789 11.1954L20.9554 11.2493C20.6691 11.7907 19.9899 11.9861 19.4594 11.6796L18.4623 11.104C18.9827 12.0872 19.0021 13.3082 18.4046 14.3423L18.0143 15.0185L18.4105 15.2472C20.0198 16.176 22.0728 15.3322 22.5629 13.5398L22.6105 13.3646ZM24 12C24 18.6278 18.6269 24 12 24C11.6337 24 11.2712 23.9827 10.9137 23.9507V23.384V22.0429L10.3263 21.704L10.328 21.7006C9.78695 21.3874 9.34232 20.9267 9.04716 20.3747L10.5768 21.2581C11.9339 22.0413 13.6691 21.5764 14.4522 20.2194L17.9625 14.1398C18.7457 12.7827 18.2808 11.048 16.9238 10.2644L11.8051 7.30905L10.1663 6.36295L8.88126 5.62063L8.55032 5.42989C8.02105 5.12421 7.84968 4.44 8.17347 3.92126L8.19158 3.89684C8.96379 2.84674 9.99958 2.01937 11.1937 1.49768L11.4417 1.38947L11.1377 1.37389C9.06189 1.26947 7.03747 2.04211 5.55874 3.50316L5.41053 3.64926C4.07958 4.96463 4.36505 7.18568 5.98526 8.12126L7.07242 8.74905L4.39368 13.3891H0.702737H0.08C0.0277895 12.9335 0 12.4699 0 12C0 5.37263 5.37263 0 12 0C18.6269 0 24 5.37263 24 12ZM10.1078 14.472C9.13979 14.472 8.35495 13.6876 8.35495 12.7196C8.35495 11.7516 9.13979 10.9667 10.1078 10.9667C11.0754 10.9667 11.8606 11.7516 11.8606 12.7196C11.8606 13.6876 11.0754 14.472 10.1078 14.472Z"
        fill="#FF6900"
      />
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
      {provider === 'FUTU' && <FutuMark size={MARK_SIZES[size]} />}
    </span>
  );
}
