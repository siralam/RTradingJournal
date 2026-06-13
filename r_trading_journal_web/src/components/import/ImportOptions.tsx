import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImportPositionMatching } from '../../types';
import { Segmented } from '../ds/Segmented';
import { TimezoneCombobox } from '../ds-primitives/timezone-combobox';

interface ImportOptionsProps {
  timezone: string;
  matching: ImportPositionMatching;
  onTimezoneChange: (tz: string) => void;
  onMatchingChange: (matching: ImportPositionMatching) => void;
}

const OPTION_LABEL_CLASS =
  'block text-[11px] font-semibold uppercase tracking-wide text-fg-muted mb-1.5';

/**
 * Per-import options — position matching + the timezone the CSV dates are read
 * in. Route-agnostic (the AI route reuses it). The timezone defaults to the
 * user's journal timezone (resolved by the caller).
 */
export function ImportOptions({
  timezone,
  matching,
  onTimezoneChange,
  onMatchingChange,
}: ImportOptionsProps) {
  const { t } = useTranslation();
  const tzId = useId();

  return (
    <div className="grid gap-3.5 mb-4">
      <div>
        <span className={OPTION_LABEL_CLASS}>
          {t('import.options.matchingLabel')}
        </span>
        <Segmented<ImportPositionMatching>
          aria-label={t('import.options.matchingLabel')}
          value={matching}
          onChange={onMatchingChange}
          options={[
            { value: 'MERGE', label: t('import.options.matchingMerge') },
            { value: 'CREATE_NEW', label: t('import.options.matchingNew') },
          ]}
        />
        <span className="block mt-1.5 text-[11.5px] leading-relaxed text-fg-muted">
          {matching === 'MERGE'
            ? t('import.options.matchingMergeHint')
            : t('import.options.matchingNewHint')}
        </span>
      </div>

      <div>
        <label htmlFor={tzId} className={OPTION_LABEL_CLASS}>
          {t('import.options.timezoneLabel')}
        </label>
        <TimezoneCombobox
          id={tzId}
          value={timezone}
          onChange={onTimezoneChange}
        />
        <span className="block mt-1.5 text-[11.5px] leading-relaxed text-fg-muted">
          {t('import.options.timezoneHint')}
        </span>
      </div>
    </div>
  );
}
