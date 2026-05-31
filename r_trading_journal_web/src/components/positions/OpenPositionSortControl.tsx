import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../ds-primitives/popover';
import { Button } from '../ds-primitives/button';
import { RadioGroup, RadioGroupItem } from '../ds-primitives/radio-group';
import { Label } from '../ds-primitives/label';
import type { OpenPositionSortBy, OpenPositionSortDir } from './PositionTable';

interface OpenPositionSortControlProps {
  /** `null` → default ordering; the popover surfaces `entryDate` selected. */
  sortBy: OpenPositionSortBy | null;
  sortDir: OpenPositionSortDir;
  onSortByChange: (sortBy: OpenPositionSortBy) => void;
  onSortDirChange: (sortDir: OpenPositionSortDir) => void;
}

/**
 * Mobile-only sort UI for the open-positions list. Desktop uses the
 * column-header click affordance in PositionTable instead.
 */
export function OpenPositionSortControl({
  sortBy,
  sortDir,
  onSortByChange,
  onSortDirChange,
}: OpenPositionSortControlProps) {
  const { t } = useTranslation();

  const sortByLabel: Record<OpenPositionSortBy, string> = {
    entryDate: t('positions.sortEntryDate'),
    lastTransactionDate: t('positions.lastTxn'),
    totalPnl: t('positions.totalPnl'),
    positionReturn: t('positions.vsBenchmark'),
    percentOfNav: t('positions.percentNAV'),
    positionSizeInR: t('positions.sizeR'),
  };
  // When the parent is in default-order mode (`sortBy === null`), surface
  // lastTransactionDate as the visually-selected option in the popover — that's
  // the default sort key.
  const displayedSortBy: OpenPositionSortBy = sortBy ?? 'lastTransactionDate';

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-2 md:hidden">
          {sortDir === 'asc' ? (
            <ArrowUp className="h-3.5 w-3.5" />
          ) : (
            <ArrowDown className="h-3.5 w-3.5" />
          )}
          <span className="text-xs">{sortByLabel[displayedSortBy]}</span>
          <ArrowUpDown className="h-3.5 w-3.5 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56">
        <div className="space-y-4">
          <div>
            <div className="text-xs font-medium text-fg-muted mb-2">
              {t('positions.sortBy')}
            </div>
            <RadioGroup
              value={displayedSortBy}
              onValueChange={(value) =>
                onSortByChange(value as OpenPositionSortBy)
              }
              className="space-y-1"
            >
              {(
                [
                  'entryDate',
                  'lastTransactionDate',
                  'totalPnl',
                  'positionReturn',
                  'percentOfNav',
                  'positionSizeInR',
                ] as OpenPositionSortBy[]
              ).map((key) => (
                <div key={key} className="flex items-center gap-2">
                  <RadioGroupItem value={key} id={`open-sort-by-${key}`} />
                  <Label htmlFor={`open-sort-by-${key}`} className="text-sm">
                    {sortByLabel[key]}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </div>

          <div>
            <RadioGroup
              value={sortDir}
              onValueChange={(value) =>
                onSortDirChange(value as OpenPositionSortDir)
              }
              className="space-y-1"
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem value="desc" id="open-sort-dir-desc" />
                <Label htmlFor="open-sort-dir-desc" className="text-sm">
                  {t('positions.sortDesc')}
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="asc" id="open-sort-dir-asc" />
                <Label htmlFor="open-sort-dir-asc" className="text-sm">
                  {t('positions.sortAsc')}
                </Label>
              </div>
            </RadioGroup>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
