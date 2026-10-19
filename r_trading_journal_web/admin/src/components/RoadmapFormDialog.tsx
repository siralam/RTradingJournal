import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdminRoadmapItem, RoadmapContentInput } from '../types';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ds-primitives/dialog';
import { Button } from '@/components/ds-primitives/button';
import { Input } from '@/components/ds-primitives/input';
import { Label } from '@/components/ds-primitives/label';
import { Textarea } from '@/components/ds-primitives/textarea';
import { Switch } from '@/components/ds-primitives/switch';
import { Segmented } from '@/components/ds';
import { useDialog } from '@/components/DialogProvider';
import {
  useCreateAdminRoadmapItem,
  useUpdateAdminRoadmapItem,
} from '../useAdmin';
import { roadmapErrorKey } from './roadmapErrors';

// Mirror the backend caps (roadmap.constants.ts) so an over-long field fails
// locally with a clear message rather than as a generic 400.
const TIME_LABEL_MAX = 60;
const TITLE_MAX = 120;
const DESCRIPTION_MAX = 2000;

type Lang = 'en' | 'zhTW';

interface Draft {
  timeLabel: string;
  title: string;
  description: string;
}

const EMPTY: Draft = { timeLabel: '', title: '', description: '' };

function draftOf(item: AdminRoadmapItem | null, lang: Lang): Draft {
  if (item === null) return { ...EMPTY };
  return lang === 'en'
    ? {
        timeLabel: item.timeLabelEn ?? '',
        title: item.titleEn,
        description: item.descriptionEn ?? '',
      }
    : {
        timeLabel: item.timeLabelZhTw ?? '',
        title: item.titleZhTw ?? '',
        description: item.descriptionZhTw ?? '',
      };
}

/**
 * Submittable: the server requires a TITLE and nothing else.
 *
 * `timeLabel` and `description` are independently optional in both languages,
 * so a bare headline is a valid entry and a Chinese variant may translate the
 * title while the body stays English — the reader's client falls back per
 * field. This used to demand a description too, which forbade both of those
 * states for no reason the server, the schema or the renderer shared.
 */
function isFilled(draft: Draft): boolean {
  return draft.title.trim() !== '';
}

/**
 * Whether the admin typed ANYTHING into this variant — the time label
 * included.
 *
 * Deliberately a different question from `isFilled`. That one decides whether
 * a variant can be SUBMITTED; this one decides whether discarding it would be
 * silent data loss. Conflating them meant a Chinese time label typed on its
 * own was thrown away on save with no warning and no error, because the
 * required-field check could not see it. That still holds now that only the
 * title is required: a Chinese description with no Chinese title would be
 * dropped just as quietly.
 */
function hasAnyInput(draft: Draft): boolean {
  return (
    draft.timeLabel.trim() !== '' ||
    draft.title.trim() !== '' ||
    draft.description.trim() !== ''
  );
}

/** Blank optional input is omitted, so the server stores null, never `""`. */
function toInput(draft: Draft): RoadmapContentInput {
  const timeLabel = draft.timeLabel.trim();
  const description = draft.description.trim();
  return {
    title: draft.title.trim(),
    ...(timeLabel === '' ? {} : { timeLabel }),
    ...(description === '' ? {} : { description }),
  };
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm">{label}</Label>
      {children}
      {hint && <p className="text-xs text-fg-muted">{hint}</p>}
    </div>
  );
}

/**
 * Create / edit one roadmap entry.
 *
 * State lives INSIDE DialogContent so Radix's unmount-on-close resets it —
 * every open seeds fresh from the current item, with no prop→state sync
 * effect. Same shape as RoleFormDialog.
 */
function RoadmapFormBody({
  item,
  onClose,
}: {
  item: AdminRoadmapItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const createItem = useCreateAdminRoadmapItem();
  const updateItem = useUpdateAdminRoadmapItem();

  const [lang, setLang] = useState<Lang>('en');
  const [en, setEn] = useState<Draft>(() => draftOf(item, 'en'));
  const [zhTW, setZhTW] = useState<Draft>(() => draftOf(item, 'zhTW'));
  const [isPublished, setIsPublished] = useState(item?.isPublished ?? false);

  const draft = lang === 'en' ? en : zhTW;
  const setDraft = lang === 'en' ? setEn : setZhTW;
  const patch = (part: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...part }));

  const zhFilled = isFilled(zhTW);
  // Anything typed but not submittable — including a lone time label, which
  // would otherwise vanish on save.
  const zhPartial = !zhFilled && hasAnyInput(zhTW);
  const canSave = isFilled(en) && !zhPartial;
  const saving = createItem.isPending || updateItem.isPending;

  async function save() {
    try {
      if (item === null) {
        await createItem.mutateAsync({
          en: toInput(en),
          ...(zhFilled ? { zhTW: toInput(zhTW) } : {}),
          isPublished,
        });
      } else {
        await updateItem.mutateAsync({
          id: item.id,
          en: toInput(en),
          // Explicit null CLEARS the translation. Omitting would leave the
          // stored one in place, so an admin who emptied both fields would
          // see their change silently ignored; blank strings are rejected by
          // the server and are never the remove signal.
          zhTW: zhFilled ? toInput(zhTW) : null,
          isPublished,
        });
      }
      onClose();
    } catch (error) {
      // Switch on the errorCode, never on the server's message: that text is
      // English-only and would land untranslated in a zh-TW dialog.
      await dialog.error(
        t(roadmapErrorKey(error)),
        t('admin.roadmapSaveFailed'),
      );
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {item === null ? t('admin.roadmapCreate') : t('admin.roadmapEdit')}
        </DialogTitle>
      </DialogHeader>

      <div className="space-y-4 py-2">
        <Segmented<Lang>
          value={lang}
          onChange={setLang}
          options={[
            { value: 'en', label: t('admin.roadmapLangEn') },
            { value: 'zhTW', label: t('admin.roadmapLangZhTw') },
          ]}
          aria-label={t('admin.roadmapLangSwitch')}
        />

        {lang === 'zhTW' && (
          <p className="text-xs text-fg-muted">
            {t('admin.roadmapZhOptionalHint')}
          </p>
        )}

        <Field
          label={t('admin.roadmapTimeLabel')}
          hint={t('admin.roadmapTimeLabelHint')}
        >
          <Input
            value={draft.timeLabel}
            maxLength={TIME_LABEL_MAX}
            onChange={(e) => patch({ timeLabel: e.target.value })}
            placeholder={t('admin.roadmapTimeLabelPlaceholder')}
          />
        </Field>

        <Field label={t('admin.roadmapItemTitle')}>
          <Input
            value={draft.title}
            maxLength={TITLE_MAX}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </Field>

        <Field
          label={t('admin.roadmapDescription')}
          hint={t('admin.roadmapDescriptionHint')}
        >
          <Textarea
            value={draft.description}
            maxLength={DESCRIPTION_MAX}
            rows={6}
            onChange={(e) => patch({ description: e.target.value })}
          />
        </Field>

        {zhPartial && (
          <p className="text-xs text-destructive" role="alert">
            {t('admin.roadmapZhPartial')}
          </p>
        )}

        <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
          <div className="min-w-0 pr-3">
            <div className="text-sm font-medium text-fg">
              {t('admin.roadmapPublished')}
            </div>
            <p className="text-xs text-fg-muted">
              {t('admin.roadmapPublishedHint')}
            </p>
          </div>
          <Switch checked={isPublished} onCheckedChange={setIsPublished} />
        </div>
      </div>

      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={saving}>
          {t('common.cancel')}
        </Button>
        <Button onClick={() => void save()} disabled={!canSave || saving}>
          {t('common.save')}
        </Button>
      </DialogFooter>
    </>
  );
}

export function RoadmapFormDialog({
  open,
  onClose,
  item,
}: {
  open: boolean;
  onClose: () => void;
  /** Null = create mode. */
  item: AdminRoadmapItem | null;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {open && <RoadmapFormBody item={item} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
