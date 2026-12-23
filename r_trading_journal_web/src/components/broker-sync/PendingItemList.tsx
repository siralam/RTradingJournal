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
import { BrokerBadge } from './BrokerIcons';
import { PendingItemCard, PendingItemKindChip } from './PendingItemCard';
import {
  formatPendingDetails,
  formatPendingSymbol,
  formatTargetLabel,
  resolveValidationErrorText,
  type TargetPositionOption,
} from './brokerSyncFormat';

export interface PendingItemListProps {
  items: BrokerPendingItem[];
  mode: 'pending' | 'dismissed';
  userTimezone: string;
  tags: Tag[];
  positionsById: ReadonlyMap<string, TargetPositionOption>;
  selectedIds: ReadonlySet<string>;
  busy: boolean;
  onToggleSelect: (id: string, checked: boolean) => void;
  onToggleSelectAll: (checked: boolean) => void;
  onEdit: (item: BrokerPendingItem) => void;
  onApprove: (item: BrokerPendingItem) => void;
  onDismiss: (item: BrokerPendingItem) => void;
  onRestore: (item: BrokerPendingItem) => void;
}

export function PendingItemList({
  items,
  mode,
  userTimezone,
  tags,
  positionsById,
  selectedIds,
  busy,
  onToggleSelect,
  onToggleSelectAll,
  onEdit,
  onApprove,
  onDismiss,
  onRestore,
}: PendingItemListProps) {
  const { t } = useTranslation();
  const { mask } = useMasking();

  const selectedOnPage = items.filter((item) =>
    selectedIds.has(item.id),
  ).length;
  const allSelected = items.length > 0 && selectedOnPage === items.length;
  const someSelected = selectedOnPage > 0 && !allSelected;

  return (
    <>
      <div className="hidden md:block">
        <Card flush className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="ds-table w-full">
              <thead>
                <tr>
                  {mode === 'pending' && (
                    <th className="w-10">
                      <Checkbox
                        checked={
                          allSelected
                            ? true
                            : someSelected
                              ? 'indeterminate'
                              : false
                        }
                        onCheckedChange={(checked) =>
                          onToggleSelectAll(checked === true)
                        }
                        aria-label={t('brokerSync.columns.selectAll')}
                      />
                    </th>
                  )}
                  <th>{t('brokerSync.columns.broker')}</th>
                  <th>{t('brokerSync.columns.date')}</th>
                  <th>{t('brokerSync.columns.type')}</th>
                  <th>{t('brokerSync.columns.symbol')}</th>
                  <th>{t('brokerSync.columns.details')}</th>
                  <th>{t('brokerSync.columns.target')}</th>
                  <th>{t('brokerSync.columns.tags')}</th>
                  <th>{t('brokerSync.columns.status')}</th>
                  <th className="text-right">
                    {t('brokerSync.columns.actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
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
                    <tr key={item.id}>
                      {mode === 'pending' && (
                        <td>
                          <Checkbox
                            checked={selectedIds.has(item.id)}
                            onCheckedChange={(checked) =>
                              onToggleSelect(item.id, checked === true)
                            }
                            aria-label={t('brokerSync.columns.selectItemFor', {
                              label: symbolLabel,
                            })}
                          />
                        </td>
                      )}
                      <td>
                        <span
                          title={providerName}
                          aria-label={providerName}
                          className="inline-flex"
                        >
                          <BrokerBadge provider={item.provider} size="sm" />
                        </span>
                      </td>
                      <td className="whitespace-nowrap text-xs text-fg-muted tabular-nums">
                        {formatDateTime(item.draftPayload.date, userTimezone)}
                      </td>
                      <td>
                        <PendingItemKindChip item={item} />
                      </td>
                      <td
                        className="font-semibold text-sm text-fg max-w-[200px]"
                        title={symbolLabel}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{symbolLabel}</span>
                          {isCryptoTrade && (
                            <Pill variant="info" className="shrink-0">
                              {t('brokerSync.item.crypto')}
                            </Pill>
                          )}
                        </div>
                      </td>
                      <td className="text-sm text-fg whitespace-nowrap tabular-nums">
                        {formatPendingDetails(item, mask, t)}
                      </td>
                      <td
                        className="text-xs text-fg-muted max-w-[200px] truncate"
                        title={targetLabel}
                      >
                        {targetLabel}
                      </td>
                      <td>
                        {item.draftPayload.tags &&
                        item.draftPayload.tags.length > 0 ? (
                          <TagDisplay
                            tags={tags}
                            selectedTagIds={item.draftPayload.tags}
                            maxVisible={2}
                          />
                        ) : (
                          <span className="text-xs text-fg-muted">—</span>
                        )}
                      </td>
                      <td className="max-w-[240px]">
                        {hasErrors ? (
                          <div className="space-y-1">
                            <Pill variant="destructive" className="gap-1">
                              <AlertCircle className="w-3 h-3" aria-hidden />
                              {t('brokerSync.item.issuesCount', {
                                count: item.validationErrors.length,
                              })}
                            </Pill>
                            <ul className="space-y-0.5 text-[11px] leading-snug text-destructive whitespace-normal">
                              {item.validationErrors.map((code) => (
                                <li key={code}>
                                  {resolveValidationErrorText(code, t)}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          <Pill variant="success" className="gap-1">
                            <CheckCircle2 className="w-3 h-3" aria-hidden />
                            {t('brokerSync.item.valid')}
                          </Pill>
                        )}
                      </td>
                      <td>
                        <div className="flex items-center justify-end gap-1">
                          {mode === 'pending' ? (
                            <>
                              <button
                                type="button"
                                className="ds-row-action"
                                disabled={busy}
                                onClick={() => onEdit(item)}
                                aria-label={t('brokerSync.actions.edit')}
                                title={t('brokerSync.actions.edit')}
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                className="ds-row-action"
                                disabled={busy}
                                onClick={() => onDismiss(item)}
                                aria-label={t('brokerSync.actions.dismiss')}
                                title={t('brokerSync.actions.dismiss')}
                              >
                                <X className="w-4 h-4" />
                              </button>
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
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <div className="space-y-3 md:hidden">
        {mode === 'pending' && items.length > 0 && (
          <div className="flex items-center gap-2 px-1">
            <Checkbox
              id="broker-sync-select-all-mobile"
              checked={
                allSelected ? true : someSelected ? 'indeterminate' : false
              }
              onCheckedChange={(checked) => onToggleSelectAll(checked === true)}
            />
            <label
              htmlFor="broker-sync-select-all-mobile"
              className="text-xs font-medium text-fg-muted cursor-pointer select-none"
            >
              {t('brokerSync.columns.selectAll')}
            </label>
          </div>
        )}
        {items.map((item) => (
          <PendingItemCard
            key={item.id}
            item={item}
            mode={mode}
            userTimezone={userTimezone}
            tags={tags}
            positionsById={positionsById}
            selected={selectedIds.has(item.id)}
            busy={busy}
            onToggleSelect={onToggleSelect}
            onEdit={onEdit}
            onApprove={onApprove}
            onDismiss={onDismiss}
            onRestore={onRestore}
          />
        ))}
      </div>
    </>
  );
}
