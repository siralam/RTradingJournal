import { memo, useState } from 'react';
import type { Tag } from '../types';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from './ds-primitives/popover';

interface TagDisplayProps {
  tags: Tag[];
  selectedTagIds: string[];
  maxVisible?: number;
}

export const TagDisplay = memo(function TagDisplay({
  tags,
  selectedTagIds,
  maxVisible = 3,
}: TagDisplayProps) {
  const [isOpen, setIsOpen] = useState(false);

  const selectedTags = selectedTagIds
    .map((tagId) => tags.find((t) => t.id === tagId))
    .filter((tag): tag is Tag => tag !== undefined);

  if (selectedTags.length === 0) return null;

  const visibleTags = selectedTags.slice(0, maxVisible);
  const remainingTags = selectedTags.slice(maxVisible);

  return (
    <div className="flex flex-wrap items-center gap-1">
      {visibleTags.map((tag) => (
        <span
          key={tag.id}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-white border border-transparent"
          style={{ backgroundColor: tag.color }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-white/80 flex-shrink-0" />
          {tag.name}
        </span>
      ))}

      {remainingTags.length > 0 && (
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <button
              className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border border-[rgba(0,0,0,0.08)] text-fg-muted bg-white hover:text-primary hover:border-primary cursor-pointer transition-colors"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(!isOpen);
              }}
            >
              +{remainingTags.length} more
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="w-auto max-w-xs p-3 z-50"
            align="start"
            side="bottom"
          >
            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-muted mb-2">
                More tags
              </div>
              <div className="flex flex-wrap gap-1">
                {remainingTags.map((tag) => (
                  <span
                    key={tag.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-white"
                    style={{ backgroundColor: tag.color }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-white/80 flex-shrink-0" />
                    {tag.name}
                  </span>
                ))}
              </div>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
});
