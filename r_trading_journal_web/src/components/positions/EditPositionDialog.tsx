import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Position, PositionMetadata, Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import { useUpdatePosition, useDeletePosition } from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ui/button';
import { DecimalInput } from '../ui/decimal-input';
import { Label } from '../ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { DateTimePicker } from '../ui/date-time-picker';
import { Textarea } from '../ui/textarea';
import { TagSelector } from '../TagSelector';

interface EditPositionDialogProps {
  position: Position | null;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  tags: Tag[];
  rPercentage: Decimal;
  positionRecordId?: string;
  metadata: PositionMetadata;
  transactionCount: number;
  entryDateTime: Date | null;
}

export function EditPositionDialog({
  position,
  isOpen,
  onOpenChange,
  tags,
  rPercentage,
  positionRecordId,
  metadata,
  transactionCount,
  entryDateTime,
}: EditPositionDialogProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const updatePositionMutation = useUpdatePosition();
  const deletePositionMutation = useDeletePosition();
  const isSubmitting =
    updatePositionMutation.isPending || deletePositionMutation.isPending;

  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [initialStopLoss, setInitialStopLoss] = useState<Decimal | null>(null);
  const [currentStopLoss, setCurrentStopLoss] = useState<Decimal | null>(null);
  const [editEntryDateTime, setEditEntryDateTime] = useState<Date | null>(null);
  const [editRemarks, setEditRemarks] = useState('');

  useEffect(() => {
    if (position && isOpen) {
      setSelectedTags(position.tags);
      setInitialStopLoss(metadata?.initialStopLoss ?? null);
      setCurrentStopLoss(metadata?.currentStopLoss ?? null);
      setEditEntryDateTime(entryDateTime);
      setEditRemarks(metadata?.remarks || '');
    }
  }, [position, isOpen]);

  const toggleTag = (tagId: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId],
    );
  };

  const handleSave = async () => {
    if (!position || !positionRecordId) {
      dialog.error(t('positions.positionNotFound'));
      return;
    }

    try {
      const updateData: Parameters<
        typeof updatePositionMutation.mutateAsync
      >[0]['data'] = { tags: selectedTags };
      if (initialStopLoss) updateData.initialStopLoss = initialStopLoss;
      if (currentStopLoss) updateData.currentStopLoss = currentStopLoss;
      if (editEntryDateTime)
        updateData.entryDate = editEntryDateTime.toISOString();
      if (editRemarks !== undefined) updateData.remarks = editRemarks;

      await updatePositionMutation.mutateAsync({
        id: positionRecordId,
        data: updateData,
      });
      onOpenChange(false);
    } catch (error) {
      console.error('Error updating position:', error);
      dialog.error(t('positions.updateFailed'));
    }
  };

  const handleDelete = async () => {
    if (!position || !positionRecordId) {
      dialog.error(t('positions.positionNotFound'));
      return;
    }

    const confirmed = await dialog.showDialog({
      title: t('positions.deleteTitle'),
      message: t('positions.deleteMessage', {
        ticker: position.ticker,
        count: transactionCount,
      }),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });

    if (!confirmed) return;

    try {
      await deletePositionMutation.mutateAsync(positionRecordId);
      onOpenChange(false);
    } catch (error) {
      console.error('Error deleting position:', error);
      dialog.error(t('positions.deleteFailed'));
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('actions.editPosition')}: {position?.ticker}
          </DialogTitle>
          <DialogDescription>
            {t('positions.editDescription')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          {position?.assetType === 'STOCK' && metadata?.exchange && (
            <div className="space-y-2">
              <Label>{t('positions.exchange')}</Label>
              <p className="text-sm text-gray-900">{metadata.exchange}</p>
            </div>
          )}

          <div className="space-y-2">
            <Label>{t('positions.entryDateTime')}</Label>
            <DateTimePicker
              value={editEntryDateTime}
              onChange={(newValue) => setEditEntryDateTime(newValue)}
            />
          </div>

          <TagSelector
            tags={tags}
            selectedTags={selectedTags}
            onToggle={toggleTag}
          />

          <div className="space-y-2">
            <Label htmlFor="initialStopLoss">
              {t('positions.initialStopLoss')}
            </Label>
            <DecimalInput
              id="initialStopLoss"
              placeholder=""
              value={initialStopLoss}
              onChange={(v) => setInitialStopLoss(v)}
            />
            <p className="text-xs text-gray-500">
              {t('positions.initialStopLossHint')}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="currentStopLoss">
              {t('positions.currentStopLoss')}
            </Label>
            <DecimalInput
              id="currentStopLoss"
              placeholder=""
              value={currentStopLoss}
              onChange={(v) => setCurrentStopLoss(v)}
            />
            <p className="text-xs text-gray-500">
              {t('positions.currentStopLossHint', { percentage: rPercentage })}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="editRemarks">{t('positions.remarks')}</Label>
            <Textarea
              id="editRemarks"
              value={editRemarks}
              onChange={(e) => setEditRemarks(e.target.value)}
              placeholder={t('positions.remarksPlaceholder')}
              rows={3}
            />
          </div>

          <div className="flex gap-2">
            <Button
              onClick={handleSave}
              className="flex-1 bg-primary hover:bg-primary/90"
              disabled={isSubmitting}
            >
              {isSubmitting ? t('common.saving') : t('common.saveChanges')}
            </Button>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={isSubmitting}
            >
              {isSubmitting ? t('common.deleting') : t('common.delete')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
