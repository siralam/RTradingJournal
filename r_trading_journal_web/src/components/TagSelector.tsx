import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Check, X, Search } from 'lucide-react';
import type { Tag } from '../types';
import { useCreateTag, useDeleteTag } from '../hooks';
import { useDialog } from './DialogProvider';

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

// Shared base for all pill elements. Deliberately excludes `border` — selected
// chips carry no border (colored background is sufficient), while control and
// unselected chips add their own border class explicitly. This prevents the
// 1 px transparent border on selected chips from ever causing a height mismatch.
const CHIP_CLS =
  'h-6 inline-flex items-center rounded-full text-xs font-medium transition-all';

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
  // Prevents the outside-click handler from closing the popover while a
  // confirmation dialog is open (dialogs render in a portal, outside containerRef).
  const dialogActiveRef = useRef(false);

  const selectedTags = options.filter((t) => value.includes(t.id));
  const visibleSelected = selectedTags.slice(0, maxVisible);
  const hiddenCount = selectedTags.length - visibleSelected.length;

  const filteredOptions = options.filter(
    (t) => !search || t.name.toLowerCase().includes(search.toLowerCase()),
  );

  useEffect(() => {
    if (!popoverOpen) return;
    const handler = (e: MouseEvent) => {
      if (dialogActiveRef.current) return;
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        closePopover();
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [popoverOpen]);

  useEffect(() => {
    if (!popoverOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (dialogActiveRef.current) return;
      if (e.key === 'Escape') closePopover();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [popoverOpen]);

  function openPopover() {
    if (popoverOpen) return;
    setPopoverOpen(true);
    setSearch('');
    setShowCreate(false);
    setTimeout(() => searchRef.current?.focus(), 30);
  }

  function closePopover() {
    setPopoverOpen(false);
    setSearch('');
    setShowCreate(false);
    setCreateName('');
    setCreateColor(PRESET_COLORS[0].hex);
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
    } else if (e.key === 'Enter' && search.trim()) {
      const exact = options.find(
        (t) => t.name.toLowerCase() === search.toLowerCase(),
      );
      if (exact) {
        toggle(exact.id);
      } else {
        setCreateName(search);
        setShowCreate(true);
        setTimeout(() => createNameRef.current?.focus(), 30);
      }
    }
  }

  const isCustomColor = !PRESET_COLORS.some((p) => p.hex === createColor);

  return (
    <div className="relative" ref={containerRef}>
      {/* Selected tag row — all pill elements share CHIP_CLS for uniform height */}
      <div className="flex flex-wrap gap-1.5 items-center min-h-7">
        {visibleSelected.map((tag) => (
          <span
            key={tag.id}
            className={`${CHIP_CLS} gap-1.5 px-2.5 text-white cursor-pointer hover:opacity-85`}
            style={{ backgroundColor: tag.color }}
            onClick={() => toggle(tag.id)}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white/80 flex-shrink-0" />
            {tag.name}
          </span>
        ))}

        {hiddenCount > 0 && (
          <button
            type="button"
            className={`${CHIP_CLS} px-2.5 border border-[rgba(0,0,0,0.08)] text-muted-foreground bg-white hover:text-primary hover:border-primary`}
            onClick={openPopover}
          >
            +{hiddenCount} more
          </button>
        )}

        <button
          type="button"
          className={`${CHIP_CLS} gap-1 px-2.5 border border-dashed border-[rgba(0,0,0,0.2)] text-muted-foreground hover:text-primary hover:border-primary hover:bg-primary/5`}
          onClick={openPopover}
        >
          <Plus className="w-2.5 h-2.5 flex-shrink-0" />
          {t('tags.tag')}
        </button>
      </div>

      {/* Popover */}
      {popoverOpen && (
        <div
          className="absolute top-full left-0 mt-1.5 z-50 w-80 bg-white rounded-xl p-2.5"
          style={{
            boxShadow:
              '0 0 0 1px rgba(0,0,0,0.06), 0 8px 28px -8px rgba(15,23,42,0.18), 0 4px 12px -4px rgba(15,23,42,0.10)',
          }}
        >
          {/* Search */}
          <div className="relative mb-2">
            <Search
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
              size={13}
            />
            <input
              ref={searchRef}
              className="w-full h-8 pl-7 pr-3 bg-[#f6f7f9] border border-[rgba(0,0,0,0.08)] rounded-lg text-[12.5px] outline-none focus:border-primary focus:bg-white transition-all"
              placeholder={t('tags.searchOrCreate')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
          </div>

          {/* Tag grid */}
          <div className="flex flex-wrap gap-1.5 max-h-52 overflow-y-auto py-1 px-0.5">
            {filteredOptions.length === 0 ? (
              <div className="text-xs text-muted-foreground text-center w-full py-3">
                {t('tags.noMatches')}
              </div>
            ) : (
              filteredOptions.map((tag) => {
                const sel = value.includes(tag.id);
                return (
                  <div
                    key={tag.id}
                    className="relative group flex items-center"
                  >
                    <span
                      className={`${CHIP_CLS} gap-1.5 px-2.5 cursor-pointer ${
                        sel
                          ? 'text-white'
                          : 'bg-[#f4f5f7] text-[#4b5563] border border-[rgba(0,0,0,0.08)] hover:border-[rgba(0,0,0,0.16)]'
                      }`}
                      style={sel ? { backgroundColor: tag.color } : undefined}
                      onClick={() => toggle(tag.id)}
                    >
                      {sel ? (
                        <Check className="w-2.5 h-2.5 flex-shrink-0" />
                      ) : (
                        <span
                          className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                          style={{ backgroundColor: tag.color }}
                        />
                      )}
                      {tag.name}
                    </span>
                    <button
                      type="button"
                      className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#6b7280] text-white items-center justify-center hidden group-hover:flex hover:bg-red-500 transition-colors"
                      onClick={(e) => void handleDelete(tag, e)}
                      disabled={deleteTagMutation.isPending}
                      title={t('common.delete')}
                    >
                      <X size={8} />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Create tag section */}
          {showCreate ? (
            <div className="border-t border-black/[0.06] mt-2 pt-2.5 px-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                {t('tags.newTag')}
              </div>
              <input
                ref={createNameRef}
                className="w-full h-8 px-2.5 bg-[#f6f7f9] border border-[rgba(0,0,0,0.08)] rounded-lg text-[12.5px] outline-none focus:border-primary focus:bg-white mb-2 transition-all"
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
              {/* Color swatches */}
              <div className="flex items-center gap-1.5 flex-wrap mb-2.5">
                {PRESET_COLORS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="rounded-full flex-shrink-0 transition-transform hover:scale-110"
                    style={{
                      width: 18,
                      height: 18,
                      backgroundColor: p.hex,
                      outline:
                        createColor === p.hex
                          ? '2px solid rgba(0,0,0,0.8)'
                          : 'none',
                      outlineOffset: 1,
                    }}
                    title={p.name}
                    onClick={() => setCreateColor(p.hex)}
                  />
                ))}

                {/* Custom color — overlaid <input type="color"> so the native picker
                    opens near the button rather than at the top-left corner of the
                    screen. The input fires onChange in real-time as the user picks,
                    updating the swatch live; "Create & add" acts as the confirm. */}
                <div
                  className="relative flex-shrink-0 rounded-full overflow-hidden"
                  style={{ width: 18, height: 18 }}
                  title={t('tags.customColor')}
                >
                  <div
                    className="w-full h-full rounded-full flex items-center justify-center"
                    style={{
                      border: isCustomColor
                        ? '2px solid rgba(0,0,0,0.8)'
                        : '1.5px dashed #cbd5e1',
                      backgroundColor: isCustomColor
                        ? createColor
                        : 'transparent',
                    }}
                  >
                    {!isCustomColor && (
                      <Plus
                        size={10}
                        className="text-muted-foreground pointer-events-none"
                      />
                    )}
                  </div>
                  <input
                    type="color"
                    className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                    value={isCustomColor ? createColor : '#3b82f6'}
                    onChange={(e) => setCreateColor(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  className="h-7 px-3 rounded-md text-xs font-medium text-muted-foreground hover:bg-black/[0.04]"
                  onClick={() => {
                    setShowCreate(false);
                    setCreateName('');
                    setCreateColor(PRESET_COLORS[0].hex);
                  }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="h-7 px-3 rounded-md text-xs font-semibold text-white bg-primary disabled:opacity-50"
                  onClick={() => void handleCreate()}
                  disabled={!createName.trim() || createTagMutation.isPending}
                >
                  {createTagMutation.isPending
                    ? t('common.saving')
                    : t('tags.createAndAdd')}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center mt-2 pt-2 border-t border-black/[0.06] px-1">
              <button
                type="button"
                className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                onClick={() => setShowCreate(true)}
              >
                <Plus size={13} />
                {t('tags.createTag')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
