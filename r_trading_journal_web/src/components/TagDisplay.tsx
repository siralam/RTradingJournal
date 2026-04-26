import { memo, useState } from 'react';
import { Tag } from '../types';
import { Badge } from './ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

interface TagDisplayProps {
  tags: Tag[];
  selectedTagIds: string[];
  maxVisible?: number;
  size?: 'sm' | 'md';
}

export const TagDisplay = memo(function TagDisplay({
  tags,
  selectedTagIds,
  maxVisible = 3,
  size = 'sm',
}: TagDisplayProps) {
  const [isOpen, setIsOpen] = useState(false);

  const selectedTags = selectedTagIds
    .map((tagId) => tags.find((t) => t.id === tagId))
    .filter((tag): tag is Tag => tag !== undefined);

  if (selectedTags.length === 0) {
    return null;
  }

  const visibleTags = selectedTags.slice(0, maxVisible);
  const remainingTags = selectedTags.slice(maxVisible);
  const hasMore = remainingTags.length > 0;

  const badgeClassName = size === 'sm' ? 'text-xs' : 'text-sm';

  return (
    <div className="flex flex-wrap items-center gap-1">
      {visibleTags.map((tag) => (
        <Badge
          key={tag.id}
          style={{ backgroundColor: tag.color }}
          className={`text-white ${badgeClassName}`}
        >
          {tag.name}
        </Badge>
      ))}

      {hasMore && (
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <button
              className={`inline-flex items-center justify-center rounded-md border border-input bg-background px-2 py-1 ${badgeClassName} hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors`}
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
              <div className="text-xs font-medium text-muted-foreground mb-2">
                Additional Tags
              </div>
              <div className="flex flex-wrap gap-1">
                {remainingTags.map((tag) => (
                  <Badge
                    key={tag.id}
                    style={{ backgroundColor: tag.color }}
                    className={`text-white ${badgeClassName}`}
                  >
                    {tag.name}
                  </Badge>
                ))}
              </div>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
});
