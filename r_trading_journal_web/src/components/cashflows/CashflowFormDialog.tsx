import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Cashflow, Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import { useAddCashflow, useUpdateCashflow } from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { DecimalInput } from '../ui/decimal-input';
import { Label } from '../ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { CurrencySelect } from '../ui/currency-select';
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

interface CashflowFormDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  editingCashflow: Cashflow | null;
  tags: Tag[];
  currency: string;
  onAddSuccess?: () => void;
}

export function CashflowFormDialog({
  isOpen,
  onOpenChange,
  editingCashflow,
  tags,
  currency,
  onAddSuccess,
}: CashflowFormDialogProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const addMutation = useAddCashflow();
  const updateMutation = useUpdateCashflow();
  const isSubmitting = addMutation.isPending || updateMutation.isPending;

  const [cashflowDateTime, setCashflowDateTime] = useState<Date | null>(
    new Date(),
  );
  const [type, setType] = useState<
    'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT'
  >('DEPOSIT');
  const [amount, setAmount] = useState<Decimal | null>(null);
  const [cashflowCurrency, setCashflowCurrency] = useState(currency);
  const [remarks, setRemarks] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    if (editingCashflow) {
      setCashflowDateTime(new Date(editingCashflow.date));
      setType(editingCashflow.type);
      setAmount(editingCashflow.amount);
      setCashflowCurrency(editingCashflow.currency);
      setRemarks(editingCashflow.remarks || '');
      setSelectedTags(editingCashflow.tags || []);
    } else {
      setCashflowDateTime(new Date());
      setType('DEPOSIT');
      setAmount(null);
      setCashflowCurrency(currency);
      setRemarks('');
      setSelectedTags([]);
    }
  }, [isOpen, editingCashflow, currency]);

  const toggleTag = (tagId: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId],
    );
  };

  const isFormValid = () => {
    return (
      cashflowDateTime &&
      type &&
      amount !== null &&
      amount.gt(0) &&
      cashflowCurrency
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid()) return;

    if (!cashflowDateTime) {
      dialog.error(t('cashflows.selectStartDateError'), t('common.error'));
      return;
    }

    try {
      const cashflowData = {
        type,
        amount: amount!,
        currency: cashflowCurrency.toUpperCase(),
        date: cashflowDateTime.toISOString(),
        remarks: remarks || undefined,
        tags: selectedTags,
      };

      if (editingCashflow) {
        await updateMutation.mutateAsync({
          id: editingCashflow.id,
          data: cashflowData,
        });
      } else {
        await addMutation.mutateAsync(cashflowData);
        onAddSuccess?.();
      }

      onOpenChange(false);
    } catch (error) {
      console.error('Error saving cashflow:', error);
      dialog.error(t('cashflows.saveFailed'));
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editingCashflow
              ? t('cashflows.editTitle')
              : t('cashflows.addTitle')}
          </DialogTitle>
          <DialogDescription>
            {editingCashflow
              ? t('cashflows.editDescription')
              : t('cashflows.addDescription')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="type">
              {t('common.type')} <span className="text-red-500">*</span>
            </Label>
            <Select
              value={type}
              onValueChange={(v) =>
                setType(v as 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT')
              }
            >
              <SelectTrigger id="type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEPOSIT">
                  {t('cashflows.deposit')}
                </SelectItem>
                <SelectItem value="WITHDRAWAL">
                  {t('cashflows.withdrawal')}
                </SelectItem>
                <SelectItem value="PROFIT">{t('cashflows.profit')}</SelectItem>
                <SelectItem value="COST">{t('cashflows.cost')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>
              {t('common.dateTime')} <span className="text-red-500">*</span>
            </Label>
            <DateTimePicker
              value={cashflowDateTime}
              onChange={(newValue) => setCashflowDateTime(newValue)}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="amount">
                {t('common.amount')} <span className="text-red-500">*</span>
              </Label>
              <DecimalInput
                id="amount"
                value={amount}
                onChange={(v) => setAmount(v)}
                placeholder=""
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="currency">
                {t('common.currency')} <span className="text-red-500">*</span>
              </Label>
              <CurrencySelect
                id="currency"
                value={cashflowCurrency}
                onValueChange={setCashflowCurrency}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="remarks">{t('common.remarksOptional')}</Label>
            <Textarea
              id="remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={t('cashflows.remarksPlaceholder')}
              rows={3}
            />
          </div>

          <TagSelector
            tags={tags}
            selectedTags={selectedTags}
            onToggle={toggleTag}
          />

          <div className="flex gap-2">
            <Button
              type="submit"
              className="flex-1 bg-primary hover:bg-primary/90"
              disabled={!isFormValid() || isSubmitting}
            >
              {isSubmitting
                ? t('common.saving')
                : editingCashflow
                  ? t('common.update')
                  : t('common.add')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
