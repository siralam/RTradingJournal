import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useMatches } from 'react-router-dom';
import { ChevronDown, Check, X } from 'lucide-react';
import { SETTINGS_SECTIONS, findSettingsSectionByPath } from './sections';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '../ds-primitives/sheet';

/**
 * Mobile-only section picker. Replaces the side-nav at narrow viewports.
 * Tap the current-section button to open a sheet that lists every section.
 */
export function SettingsMobilePicker() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const matches = useMatches();
  const [open, setOpen] = useState(false);

  // The leaf match's `pathname` is the absolute path; its segment is the last
  // chunk. Reading from the router instead of munging `location.pathname`
  // means nested settings sub-routes added later (e.g. `/settings/r-unit/edit`)
  // still resolve to the correct section row.
  const leaf = matches[matches.length - 1];
  const leafSegment = leaf.pathname.split('/').filter(Boolean)[1];
  const current = findSettingsSectionByPath(leafSegment);
  const CurrentIcon = current?.icon;

  const onPick = (path: string) => {
    setOpen(false);
    navigate(`/settings/${path}`);
  };

  return (
    <div className="md:hidden mb-4">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-surface px-3 py-2.5 text-left text-sm text-fg hover:bg-surface-sunken transition-colors"
            aria-haspopup="dialog"
            aria-expanded={open}
          >
            {CurrentIcon && (
              <span className="inline-flex w-5 h-5 items-center justify-center text-fg-muted shrink-0">
                <CurrentIcon className="w-4 h-4" />
              </span>
            )}
            <span className="flex-1 font-medium">
              {current ? t(current.labelKey) : t('settings.title')}
            </span>
            <ChevronDown className="w-4 h-4 text-fg-muted shrink-0" />
          </button>
        </SheetTrigger>
        <SheetContent side="bottom" className="p-0 max-h-[80vh] flex flex-col">
          <SheetHeader className="flex flex-row items-center justify-between border-b border-border px-4 py-3 space-y-0">
            <SheetTitle className="text-base">
              {t('settings.pickerSectionsTitle')}
            </SheetTitle>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex w-8 h-8 items-center justify-center rounded-md text-fg-muted hover:bg-surface-sunken transition-colors"
              aria-label={t('common.close')}
            >
              <X className="w-4 h-4" />
            </button>
          </SheetHeader>
          <div className="overflow-y-auto p-2">
            {SETTINGS_SECTIONS.map((group, gi) => (
              <div key={group.labelKey} className={gi > 0 ? 'mt-3' : ''}>
                <div className="px-2 pb-1 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
                  {t(group.labelKey)}
                </div>
                <div className="flex flex-col gap-px">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = current?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onPick(item.path)}
                        className={[
                          'flex items-center gap-3 w-full px-3 py-2.5 rounded-md text-sm transition-colors',
                          active
                            ? 'bg-primary-soft text-primary font-medium'
                            : 'text-fg hover:bg-surface-sunken',
                        ].join(' ')}
                      >
                        <Icon className="w-4 h-4 text-fg-muted shrink-0" />
                        <span className="flex-1 text-left">
                          {t(item.labelKey)}
                        </span>
                        {active && (
                          <Check className="w-4 h-4 text-primary shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
