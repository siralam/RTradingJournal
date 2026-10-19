import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Upload } from 'lucide-react';
import type { ImportPositionMatching } from '../../types';
import { Card } from '../ds/Card';
import { cn } from '../ds-primitives/utils';
import { ImportOptions } from './ImportOptions';

/** Mirrors the backend's 10 MiB upload cap so the user gets instant feedback. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

interface ImportUploadCardProps {
  timezone: string;
  matching: ImportPositionMatching;
  onTimezoneChange: (tz: string) => void;
  onMatchingChange: (matching: ImportPositionMatching) => void;
  /** Called with a validated .csv File ready to upload. */
  onFile: (file: File) => void;
  /** A drop / upload error message to surface under the dropzone (null = none). */
  error: string | null;
  /** Client-side validation failed — replace the current error message. */
  onError: (message: string) => void;
}

export function ImportUploadCard({
  timezone,
  matching,
  onTimezoneChange,
  onMatchingChange,
  onFile,
  error,
  onError,
}: ImportUploadCardProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      onError(t('import.upload.errExcel'));
      return;
    }
    if (!/\.csv$/i.test(file.name)) {
      onError(t('import.upload.errNotCsv', { name: file.name }));
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      onError(t('import.upload.errTooLarge'));
      return;
    }
    onFile(file);
  };

  const openPicker = () => inputRef.current?.click();

  return (
    <Card className="p-5">
      <h3 className="text-sm font-bold text-fg mb-0.5">
        {t('import.upload.title')}
      </h3>
      <p className="text-xs text-fg-muted mb-3.5">
        {t('import.upload.subtitle')}
      </p>

      <ImportOptions
        timezone={timezone}
        matching={matching}
        onTimezoneChange={onTimezoneChange}
        onMatchingChange={onMatchingChange}
      />

      <div
        role="button"
        tabIndex={0}
        aria-label={t('import.upload.dropAriaLabel')}
        onClick={openPicker}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openPicker();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={cn(
          'flex flex-col items-center justify-center gap-2 text-center min-h-[240px] px-6 py-8 rounded-lg border-[1.5px] border-dashed cursor-pointer transition-colors',
          dragOver
            ? 'border-primary bg-primary-soft'
            : 'border-border-stronger bg-surface-sunken hover:border-primary hover:bg-primary-soft',
        )}
      >
        <span className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-surface text-primary shadow-sm mb-1">
          <Upload className="w-5 h-5" />
        </span>
        <span className="text-sm font-semibold text-fg">
          {t('import.upload.dropTitlePrefix')}
          <span className="text-primary">{t('import.upload.browse')}</span>
        </span>
        <span className="text-xs text-fg-muted">
          {t('import.upload.dropSub')}
        </span>
        {error && (
          <span
            role="alert"
            className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-semibold text-destructive"
          >
            <AlertCircle className="w-3.5 h-3.5" />
            {error}
          </span>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </Card>
  );
}
