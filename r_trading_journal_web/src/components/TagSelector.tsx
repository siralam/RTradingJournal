import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus, Search, X } from 'lucide-react';
import type { Tag } from '../types';
import { useCreateTag, useDeleteTag } from '../hooks';
import { useDialog } from './DialogProvider';
import { SectionLabel, TagChip } from './ds';
import { Button } from './ds-primitives/button';
import { Input } from './ds-primitives/input';

const PRESET_COLORS = [
  { name: 'blue', hex: '#2563eb' },
  { name: 'green', hex: '#16a34a' },
  { name: 'purple', hex: '#9333ea' },
  { name: 'amber', hex: '#f59e0b' },
  { name: 'red', hex: '#dc2626' },
  { name: 'cyan', hex: '#0891b2' },
  { name: 'slate', hex: '#475569' },
  { name: 'teal', hex: '#0d9488' },
];

interface TagSelectorProps {
  value: string[];
  options: Tag[];
  maxVisible?: number;
  onChange: (ids: string[]) => void;
}

export function TagSelector({
  value,
  options,
  maxVisible = 5,
  onChange,
}: TagSelectorProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const createTagMutation = useCreateTag();
  const deleteTagMutation = useDeleteTag();

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createColor, setCreateColor] = useState(PRESET_COLORS[0].hex);

  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const createNameRef = useRef<HTMLInputElement>(null);
  // Confirm dialogs render in a portal outside containerRef. While one
  // is up, suppress the outside-click handler so it doesn't dismiss the
  // popover beneath.
  const dialogActiveRef = useRef(false);

  const selectedTags = options.filter((tag) => value.includes(tag.id));
  const visibleSelected = selectedTags.slice(0, maxVisible);
  const hiddenCount = selectedTags.length - visibleSelected.length;

  const filteredOptions = options.filter(
    (tag) => !search || tag.name.toLowerCase().includes(search.toLowerCase()),
  );

  const closePopover = useCallback(() => {
    setPopoverOpen(false);
    setSearch('');
    setShowCreate(false);
    setCreateName('');
    setCreateColor(PRESET_COLORS[0].hex);
  }, []);

  useEffect(() => {
    if (!popoverOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (dialogActiveRef.current) return;
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        closePopover();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (dialogActiveRef.current) return;
      if (e.key === 'Escape') closePopover();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [popoverOpen, closePopover]);

  // Auto-focus the search box when the popover opens, and the new-tag
  // name field when the create form opens. useEffect runs after the
  // commit so the element exists in the DOM — no setTimeout race.
  useEffect(() => {
    if (popoverOpen) searchRef.current?.focus();
  }, [popoverOpen]);

  useEffect(() => {
    if (showCreate) createNameRef.current?.focus();
  }, [showCreate]);

  function openPopover() {
    if (popoverOpen) return;
    setPopoverOpen(true);
    setSearch('');
    setShowCreate(false);
  }

  function toggle(id: string) {
    if (value.includes(id)) {
      onChange(value.filter((x) => x !== id));
    } else {
      onChange([...value, id]);
    }
  }

  async function handleDelete(tag: Tag, e: React.MouseEvent) {
    e.stopPropagation();
    dialogActiveRef.current = true;
    try {
      const confirmed = await dialog.showDialog({
        title: t('tags.deleteTagTitle'),
        message: t('tags.deleteTagMessage'),
        icon: 'warning',
        primaryButton: { label: t('common.delete'), variant: 'destructive' },
        showCancel: true,
      });
      if (!confirmed) return;
      await deleteTagMutation.mutateAsync(tag.id);
      if (value.includes(tag.id)) {
        onChange(value.filter((x) => x !== tag.id));
      }
    } catch {
      dialog.error(t('tags.deleteTagFailed'));
    } finally {
      dialogActiveRef.current = false;
    }
  }

  async function handleCreate() {
    const name = createName.trim();
    if (!name) {
      createNameRef.current?.focus();
      return;
    }
    try {
      const newTag = await createTagMutation.mutateAsync({
        name,
        color: createColor,
      });
      onChange([...value, newTag.id]);
      setCreateName('');
      setCreateColor(PRESET_COLORS[0].hex);
      setShowCreate(false);
      setSearch('');
    } catch {
      dialog.error(t('tags.createTagFailed'));
    }
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      closePopover();
      return;
    }
    if (e.key === 'Enter' && search.trim()) {
      const exact = options.find(
        (tag) => tag.name.toLowerCase() === search.toLowerCase(),
      );
      if (exact) {
        toggle(exact.id);
      } else {
        // Switching to create mode — the showCreate useEffect above
        // handles focusing the name field after commit.
        setCreateName(search);
        setShowCreate(true);
      }
    }
  }

  const isCustomColor = !PRESET_COLORS.some((p) => p.hex === createColor);

  return (
    <div className="relative" ref={containerRef}>
      {/* Selected row */}
      <div className="flex flex-wrap items-center gap-1.5 min-h-7">
        {visibleSelected.map((tag) => (
          <TagChip
            key={tag.id}
            label={tag.name}
            color={tag.color}
            variant="solid"
            onClick={() => toggle(tag.id)}
          />
        ))}

        {hiddenCount > 0 && (
          <button type="button" className="ds-tag-more" onClick={openPopover}>
            {t('tags.moreCount', { count: hiddenCount })}
          </button>
        )}

        <button type="button" className="ds-tag-add" onClick={openPopover}>
          <Plus className="w-2.5 h-2.5" aria-hidden />
          {t('tags.tag')}
        </button>
      </div>

      {popoverOpen && (
        <div
          className="ds-tag-popover left-0 mt-1.5"
          style={{ top: '100%' }}
          role="dialog"
          aria-label={t('tags.manageTags')}
        >
          {/* Search */}
          <div className="relative mb-2">
            <Search
              className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none fg-muted"
              size={13}
              aria-hidden
            />
            <Input
              ref={searchRef}
              className="ds-input--sm ds-input--leading"
              placeholder={t('tags.searchOrCreate')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
          </div>

          {/* Grid */}
          <div className="flex flex-wrap gap-1.5 max-h-52 overflow-y-auto py-1 px-0.5">
            {filteredOptions.length === 0 ? (
              <div className="w-full text-center py-3 t-body-sm fg-muted">
                {t('tags.noMatches')}
              </div>
            ) : (
              filteredOptions.map((tag) => {
                const selected = value.includes(tag.id);
                return (
                  <div
                    key={tag.id}
                    className="relative group flex items-center"
                  >
                    <TagChip
                      label={tag.name}
                      color={tag.color}
                      variant={selected ? 'solid' : 'soft'}
                      leading={
                        selected ? (
                          <Check
                            className="w-2.5 h-2.5 flex-shrink-0"
                            aria-hidden
                          />
                        ) : undefined
                      }
                      onClick={() => toggle(tag.id)}
                    />
                    <button
                      type="button"
                      className="ds-tag-delete absolute -top-1 -right-1 hidden group-hover:inline-flex"
                      onClick={(e) => void handleDelete(tag, e)}
                      disabled={deleteTagMutation.isPending}
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                    >
                      <X size={8} aria-hidden />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Create section */}
          {showCreate ? (
            <div className="ds-tag-popover-section mt-2 pt-2.5 px-1">
              <SectionLabel className="block mb-2">
                {t('tags.newTag')}
              </SectionLabel>
              <Input
                ref={createNameRef}
                className="ds-input--sm mb-2"
                placeholder={t('tags.tagNamePlaceholder')}
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreate();
                  }
                }}
              />

              {/* Swatch row */}
              <div className="flex items-center gap-1.5 flex-wrap mb-2.5">
                {PRESET_COLORS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="ds-swatch"
                    data-selected={createColor === p.hex}
                    style={
                      {
                        ['--_swatch-color' as string]: p.hex,
                      } as React.CSSProperties
                    }
                    title={p.name}
                    onClick={() => setCreateColor(p.hex)}
                    aria-label={p.name}
                  />
                ))}

                {/* Custom color: overlaid <input type="color"> so the
                 *  native picker opens near the swatch rather than at
                 *  the screen origin. */}
                <div
                  className="relative flex-shrink-0"
                  title={t('tags.customColor')}
                >
                  <div
                    className="ds-swatch ds-swatch--custom"
                    data-selected={isCustomColor}
                    style={
                      isCustomColor
                        ? ({
                            ['--_swatch-color' as string]: createColor,
                          } as React.CSSProperties)
                        : undefined
                    }
                  >
                    {!isCustomColor && <Plus size={10} aria-hidden />}
                  </div>
                  <input
                    type="color"
                    className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                    value={isCustomColor ? createColor : PRESET_COLORS[0].hex}
                    onChange={(e) => setCreateColor(e.target.value)}
                    aria-label={t('tags.customColor')}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-1.5">
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => {
                    setShowCreate(false);
                    setCreateName('');
                    setCreateColor(PRESET_COLORS[0].hex);
                  }}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  size="sm"
                  onClick={() => void handleCreate()}
                  disabled={!createName.trim() || createTagMutation.isPending}
                >
                  {createTagMutation.isPending
                    ? t('common.saving')
                    : t('tags.createAndAdd')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="ds-tag-popover-section flex items-center mt-2 pt-2 px-1">
              <button
                type="button"
                className="inline-flex items-center gap-1 t-label-md fg-primary hover:underline"
                onClick={() => setShowCreate(true)}
              >
                <Plus size={13} aria-hidden />
                {t('tags.createTag')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
