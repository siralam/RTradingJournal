import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, FileSpreadsheet, Sparkles } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ds-primitives/dialog';
import { cn } from '../ds-primitives/utils';

interface ImportChooserDialogProps {
  open: boolean;
  /** Closing the dialog (X / Escape / outside click) cancels and leaves the page. */
  onCancel: () => void;
  onPickCsv: () => void;
  /**
   * Opens the AI chat (Milestone 1, ADR-43): a plain chatbot with NO import
   * context yet (file upload + canonical-row extraction come later). Omitting
   * this handler makes the AI card a silent no-op.
   */
  onPickAi?: () => void;
}

interface ChoiceCardProps {
  icon: ReactNode;
  accent: 'primary' | 'ai';
  title: string;
  desc: string;
  chips: string[];
  /** Omitted on a not-yet-built option — the card stays active-looking but inert. */
  onClick?: () => void;
}

function ChoiceCard({
  icon,
  accent,
  title,
  desc,
  chips,
  onClick,
}: ChoiceCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-start gap-2 p-4 text-left rounded-xl border border-border-strong bg-surface transition-all hover:border-primary hover:-translate-y-px hover:shadow-md"
    >
      <span
        className={cn(
          'inline-flex items-center justify-center w-[38px] h-[38px] rounded-lg',
          accent === 'primary'
            ? 'bg-primary-soft text-primary'
            : 'bg-dividends-soft text-dividends',
        )}
      >
        {icon}
      </span>
      <span className="text-[14.5px] font-bold text-fg">{title}</span>
      <span className="text-[12.5px] leading-relaxed text-fg-muted">
        {desc}
      </span>
      <span className="flex flex-wrap gap-1.5 mt-0.5">
        {chips.map((chip) => (
          <span
            key={chip}
            className="px-2 py-0.5 rounded-pill bg-surface-sunken text-fg-muted text-[10.5px] font-semibold tracking-wide"
          >
            {chip}
          </span>
        ))}
      </span>
    </button>
  );
}

/**
 * Method chooser shown over the import page. Picking CSV starts the wizard;
 * closing the dialog leaves the page. See the design "Import Data" chooser.
 */
export function ImportChooserDialog({
  open,
  onCancel,
  onPickCsv,
  onPickAi,
}: ImportChooserDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{t('import.chooser.title')}</DialogTitle>
          <DialogDescription>{t('import.chooser.subtitle')}</DialogDescription>
        </DialogHeader>

        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <ChoiceCard
            icon={<FileSpreadsheet className="w-5 h-5" />}
            accent="primary"
            title={t('import.chooser.csvTitle')}
            desc={t('import.chooser.csvDesc')}
            chips={[
              t('import.chooser.csvChipFormat'),
              t('import.chooser.csvChipTemplate'),
              t('import.chooser.csvChipInstant'),
            ]}
            onClick={onPickCsv}
          />
          <ChoiceCard
            icon={<Sparkles className="w-5 h-5" />}
            accent="ai"
            title={t('import.chooser.aiTitle')}
            desc={t('import.chooser.aiDesc')}
            chips={[
              t('import.chooser.aiChipFormat'),
              t('import.chooser.aiChipAsks'),
              t('import.chooser.aiChipMessy'),
            ]}
            onClick={onPickAi}
          />
        </div>

        <div className="flex items-center gap-1.5 text-[11.5px] text-fg-muted">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{t('import.chooser.footnote')}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
