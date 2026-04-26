import { useTranslation } from 'react-i18next';
import { Tag } from '../types';
import { Badge } from './ui/badge';
import { Label } from './ui/label';

interface TagSelectorProps {
  tags: Tag[];
  selectedTags: string[];
  onToggle: (tagId: string) => void;
  label?: string;
}

export function TagSelector({
  tags,
  selectedTags,
  onToggle,
  label,
}: TagSelectorProps) {
  const { t } = useTranslation();
  const displayLabel = label ?? t('tags.tagsLabel');

  return (
    <div className="space-y-2">
      <Label>{displayLabel}</Label>
      {tags.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {tags.map((tag) => (
            <Badge
              key={tag.id}
              style={{
                backgroundColor: tag.color,
                opacity: selectedTags.includes(tag.id) ? 1 : 0.3,
              }}
              className="cursor-pointer hover:opacity-100 transition-opacity text-white"
              onClick={() => onToggle(tag.id)}
            >
              {tag.name}
            </Badge>
          ))}
        </div>
      ) : (
        <p className="text-sm text-gray-500">{t('tags.noTagsAvailable')}</p>
      )}
    </div>
  );
}
