import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Tag } from '../../types';
import { FilterChip } from '../ds';

interface PositionsTagFilterProps {
  /** Tags to offer as chips (empty → component hidden). */
  tags: Tag[];
  activeTagIds: string[];
  onToggle: (tagId: string) => void;
  onClear: () => void;
}

/**
 * Inline tag-filter chip row above the open and closed positions tables.
 * Multi-select with AND semantics (a position must carry EVERY active tag to
 * remain visible). This is presentation only: the open tab filters in the
 * browser, the closed tab sends the ids to the server.
 */
export function PositionsTagFilter({
  tags,
  activeTagIds,
  onToggle,
  onClear,
}: PositionsTagFilterProps) {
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
