import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Pencil,
  RotateCcw,
  X,
} from 'lucide-react';
import type { BrokerPendingItem } from '../../utils/api';
import type { Tag } from '../../types';
import { useMasking } from '../../masking-context';
import { formatDateTime } from '../../utils/datetime';
import { Card, Pill } from '../ds';
import { Button } from '../ds-primitives/button';
import { Checkbox } from '../ds-primitives/checkbox';
import { TagDisplay } from '../TagDisplay';
import { TransactionTypeChip } from '../transactions/TransactionTypeChip';
import { CashflowTypeChip } from '../cashflows/CashflowTypeChip';
import { BrokerBadge } from './BrokerIcons';
import {
  formatPendingDetails,
  formatPendingSymbol,
  formatTargetLabel,
  resolveValidationErrorText,
  type TargetPositionOption,
} from './brokerSyncFormat';

export interface PendingItemCardProps {
  item: BrokerPendingItem;
  mode: 'pending' | 'dismissed';
  userTimezone: string;
  tags: Tag[];
  positionsById: ReadonlyMap<string, TargetPositionOption>;
  selected: boolean;
  busy: boolean;
  onToggleSelect: (id: string, checked: boolean) => void;
  onEdit: (item: BrokerPendingItem) => void;
  onApprove: (item: BrokerPendingItem) => void;
  onDismiss: (item: BrokerPendingItem) => void;
  onRestore: (item: BrokerPendingItem) => void;
}

export function PendingItemKindChip({ item }: { item: BrokerPendingItem }) {
  const { t } = useTranslation();
  const draft = item.draftPayload;
  if (draft.recordKind === 'TRADE') {
    return <TransactionTypeChip type={draft.side} />;
  }
  if (draft.recordKind === 'DIVIDEND') {
    return <TransactionTypeChip type="DIVIDEND" />;
  }
  if (draft.recordKind === 'CASHFLOW') {
    return <CashflowTypeChip type={draft.type} />;
  }
  return <Pill variant="info">{t('brokerSync.kinds.FX_CONVERSION')}</Pill>;
}

export function PendingItemCard({
  item,
  mode,
  userTimezone,
  tags,
  positionsById,
  selected,
  busy,
  onToggleSelect,
  onEdit,
  onApprove,
  onDismiss,
  onRestore,
}: PendingItemCardProps) {
  const { t } = useTranslation();
  const { mask } = useMasking();
  const hasErrors = item.validationErrors.length > 0;
  const symbolLabel = formatPendingSymbol(item);
  const targetLabel = formatTargetLabel(item, positionsById, t);
  const isCryptoTrade =
    item.draftPayload.recordKind === 'TRADE' &&
    item.draftPayload.assetType === 'CRYPTO';
  const providerName = t(
    item.provider === 'FUTU'
      ? 'brokerSync.brokers.futu.name'
      : 'brokerSync.brokers.ibkr.name',
  );

  return (
    <Card className="space-y-3 p-3.5">
      <div className="flex items-start gap-3">
        {mode === 'pending' && (
          <Checkbox
            checked={selected}
            onCheckedChange={(checked) =>
              onToggleSelect(item.id, checked === true)
            }
            aria-label={t('brokerSync.columns.selectItemFor', {
              label: symbolLabel,
            })}
            className="mt-1 shrink-0"
          />
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span title={providerName} className="shrink-0">
                <BrokerBadge provider={item.provider} size="sm" />
              </span>
              <PendingItemKindChip item={item} />
              <span className="font-semibold text-sm text-fg truncate">
                {symbolLabel}
              </span>
              {isCryptoTrade && (
                <Pill variant="info" className="shrink-0">
                  {t('brokerSync.item.crypto')}
                </Pill>
              )}
            </div>
            {hasErrors ? (
              <Pill variant="destructive" className="gap-1">
                <AlertCircle className="w-3 h-3" aria-hidden />
                {t('brokerSync.item.issuesCount', {
                  count: item.validationErrors.length,
                })}
              </Pill>
            ) : (
              <Pill variant="success" className="gap-1">
                <CheckCircle2 className="w-3 h-3" aria-hidden />
                {t('brokerSync.item.valid')}
              </Pill>
            )}
          </div>

          <div className="text-sm text-fg tabular-nums">
            {formatPendingDetails(item, mask, t)}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
            <span>{formatDateTime(item.draftPayload.date, userTimezone)}</span>
            {item.recordKind === 'TRADE' || item.recordKind === 'DIVIDEND' ? (
              <span className="truncate">{targetLabel}</span>
            ) : null}
          </div>

          {item.draftPayload.remarks && (
            <p className="text-xs text-fg-subtle break-words">
              {item.draftPayload.remarks}
            </p>
          )}

          {item.draftPayload.tags && item.draftPayload.tags.length > 0 && (
            <TagDisplay tags={tags} selectedTagIds={item.draftPayload.tags} />
          )}

          {hasErrors && (
            <ul className="space-y-0.5 text-xs text-destructive">
              {item.validationErrors.map((code) => (
                <li key={code}>{resolveValidationErrorText(code, t)}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-border">
        {mode === 'pending' ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onEdit(item)}
            >
              <Pencil className="w-3.5 h-3.5" />
              {t('brokerSync.actions.edit')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onDismiss(item)}
            >
              <X className="w-3.5 h-3.5" />
              {t('brokerSync.actions.dismiss')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy || hasErrors}
              onClick={() => onApprove(item)}
            >
              <Check className="w-3.5 h-3.5" />
              {t('brokerSync.actions.approve')}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => onRestore(item)}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t('brokerSync.actions.restore')}
          </Button>
        )}
      </div>
    </Card>
  );
}
