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
import type {
  ClosedPositionSortBy,
  ClosedPositionSortByOrNull,
  ClosedPositionSortDir,
} from './ClosedPositionTable';

interface ClosedPositionSortControlProps {
  sortBy: ClosedPositionSortByOrNull;
  sortDir: ClosedPositionSortDir;
  onSortByChange: (sortBy: ClosedPositionSortBy) => void;
  onSortDirChange: (sortDir: ClosedPositionSortDir) => void;
}

/**
 * Mobile-only sort UI for the closed-positions list. Desktop uses the
 * column-header click affordance in ClosedPositionTable instead.
 */
export function ClosedPositionSortControl({
  sortBy,
  sortDir,
  onSortByChange,
  onSortDirChange,
}: ClosedPositionSortControlProps) {
  const { t } = useTranslation();

  const sortByLabel: Record<ClosedPositionSortBy, string> = {
    entryDate: t('positions.sortEntryDate'),
    exitDate: t('positions.sortExitDate'),
    days: t('positions.sortDays'),
    realisedPnl: t('positions.sortRealisedPnl'),
    returnPercent: t('positions.sortReturn'),
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-2 md:hidden">
          {sortBy === null ? (
            <ArrowUpDown className="h-3.5 w-3.5 opacity-60" />
          ) : sortDir === 'asc' ? (
            <ArrowUp className="h-3.5 w-3.5" />
          ) : (
            <ArrowDown className="h-3.5 w-3.5" />
          )}
          <span className="text-xs">
            {sortBy ? sortByLabel[sortBy] : t('positions.sortDefault')}
          </span>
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
              value={sortBy ?? ''}
              onValueChange={(value) =>
                onSortByChange(value as ClosedPositionSortBy)
              }
              className="space-y-1"
            >
              {(
                [
                  'exitDate',
                  'entryDate',
                  'days',
                  'realisedPnl',
                  'returnPercent',
                ] as ClosedPositionSortBy[]
              ).map((key) => (
                <div key={key} className="flex items-center gap-2">
                  <RadioGroupItem value={key} id={`sort-by-${key}`} />
                  <Label htmlFor={`sort-by-${key}`} className="text-sm">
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
                onSortDirChange(value as ClosedPositionSortDir)
              }
              className="space-y-1"
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem value="desc" id="sort-dir-desc" />
                <Label htmlFor="sort-dir-desc" className="text-sm">
                  {t('positions.sortDesc')}
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="asc" id="sort-dir-asc" />
                <Label htmlFor="sort-dir-asc" className="text-sm">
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
