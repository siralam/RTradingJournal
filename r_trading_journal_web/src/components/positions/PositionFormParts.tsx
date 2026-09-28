import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CoinsIcon, ShapesIcon, TrendingUpIcon } from 'lucide-react';
import type { AssetType } from '../../types';
import { cn } from '../ds-primitives/utils';
import { Input } from '../ds-primitives/input';

/**
 * Parts of the add position form that only show what they are given (no
 * data loading, no saving). The add position dialog uses them, and so does
 * the front page's asset preview, so the two always look the same.
 */

/** A field's name, with a red star when it is required and an optional hint. */
export function FieldLabel({
  text,
  required,
  hint,
}: {
  text: string;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div className="mb-1.5 flex items-center gap-1 t-label-sm">
      <span>{text}</span>
      {required && <span className="fg-destructive">*</span>}
      {hint && <span className="ml-auto t-caption fg-muted">{hint}</span>}
    </div>
  );
}

/** A numbered step title, like "1 · Position details". */
export function StepHeading({
  step,
  title,
  sub,
}: {
  step: number;
  title: string;
  sub: string;
}) {
  return (
    <div className="mb-4 flex items-center gap-2.5">
      <div className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-fg text-[11px] font-bold text-fg-inverted">
        {step}
      </div>
      <div>
        <div className="t-title-5 leading-none">{title}</div>
        <div className="mt-0.5 t-caption fg-muted">{sub}</div>
      </div>
    </div>
  );
}

const ASSET_TYPES: ReadonlyArray<{
  value: AssetType;
  icon: ReactNode;
  labelKey: string;
}> = [
  {
    value: 'STOCK',
    icon: <TrendingUpIcon className="size-3.5" />,
    labelKey: 'positions.stock',
  },
  {
    value: 'CRYPTO',
    icon: <CoinsIcon className="size-3.5" />,
    labelKey: 'positions.crypto',
  },
  {
    value: 'CUSTOM',
    icon: <ShapesIcon className="size-3.5" />,
    labelKey: 'positions.custom',
  },
];

/** The Stock / Crypto / Custom buttons. `value` is `''` before a pick. */
export function AssetTypePicker({
  value,
  onChange,
}: {
  value: AssetType | '';
  onChange: (next: AssetType) => void;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <FieldLabel text={t('positions.assetType')} required />
      <div className="grid grid-cols-3 gap-1.5">
        {ASSET_TYPES.map((type) => {
          const picked = value === type.value;
          return (
            <button
              key={type.value}
              type="button"
              onClick={() => onChange(type.value)}
              aria-selected={picked}
              className={cn(
                'flex h-10 min-w-0 items-center justify-center gap-2 rounded-md border px-2 t-label-lg transition-colors',
                picked
                  ? 'border-border bg-surface text-fg shadow-sm'
                  : 'border-transparent bg-surface-sunken text-fg-muted hover:bg-surface-sunken/60 hover:text-fg',
              )}
            >
              <span className={picked ? 'text-primary' : ''}>{type.icon}</span>
              <span className="truncate">{t(type.labelKey)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The Symbol and Name fields of a custom asset (one priced by hand). */
export function CustomAssetFields({
  ticker,
  onTickerChange,
  name,
  onNameChange,
}: {
  ticker: string;
  onTickerChange: (next: string) => void;
  name: string;
  onNameChange: (next: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div>
        <FieldLabel text={t('positions.symbol')} required />
        <Input
          id="customTicker"
          placeholder={t('positions.customTickerPlaceholder')}
          value={ticker}
          onChange={(e) => onTickerChange(e.target.value)}
          maxLength={50}
          className="h-9"
        />
        <p className="mt-1.5 t-caption fg-muted">
          {t('positions.customTickerHint')}
        </p>
      </div>
      <div>
        <FieldLabel text={t('positions.name')} />
        <Input
          id="customName"
          placeholder={t('positions.customNamePlaceholder')}
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          maxLength={200}
          className="h-9"
        />
        <p className="mt-1.5 t-caption fg-muted">
          {t('positions.customNameHint')}
        </p>
      </div>
    </>
  );
}
