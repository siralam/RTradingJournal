import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Tag } from '../../types';
import { FilterChip } from '../ds';

interface OpenPositionsTagFilterProps {
  /** Tags actually present on the open positions (empty → component hidden). */
  tags: Tag[];
  activeTagIds: string[];
  onToggle: (tagId: string) => void;
  onClear: () => void;
}

/**
 * Inline tag-filter chip row above the open-positions table. Multi-select with
 * AND semantics (a position must carry EVERY active tag to remain visible) —
 * the AND logic lives in the parent's filter; this is presentation only.
 */
export function OpenPositionsTagFilter({
  tags,
  activeTagIds,
  onToggle,
  onClear,
}: OpenPositionsTagFilterProps) {
  const { t } = useTranslation();

  if (tags.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="shrink-0 text-[11px] font-medium uppercase tracking-wide text-fg-muted">
        {t('positions.filterByTag')}
      </span>
      {tags.map((tag) => (
        <FilterChip
          key={tag.id}
          label={tag.name}
          color={tag.color}
          active={activeTagIds.includes(tag.id)}
          onClick={() => onToggle(tag.id)}
        />
      ))}
      {activeTagIds.length > 0 && (
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1 text-xs text-fg-muted transition-colors hover:text-fg"
        >
          <X className="h-3 w-3" />
          {t('common.clear')}
        </button>
      )}
    </div>
  );
}
