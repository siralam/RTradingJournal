import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowUp,
  Languages,
  Map,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { AdminRoadmapItem } from '../types';
import {
  useAdminRoadmap,
  useDeleteAdminRoadmapItem,
  useReorderAdminRoadmap,
} from '../useAdmin';
import { Button } from '@/components/ds-primitives/button';
import { Badge } from '@/components/ds-primitives/badge';
import { Card } from '@/components/ds';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/EmptyState';
import { errorReferenceCode } from '@/utils/api';
import { useDialog } from '@/components/DialogProvider';
import { RoadmapFormDialog } from './RoadmapFormDialog';
import { reorderedIds } from './roadmapReorder';
import { isStaleReorder, roadmapErrorKey } from './roadmapErrors';

/**
 * Whether this entry has a Chinese variant at all.
 *
 * The TITLE is the test, and only the title. It is the one field a variant
 * cannot exist without, so its presence is exactly "there is a translation
 * here". Requiring the description too — which this did while the server
 * demanded both fields together — would now mark a fully-intentional
 * Chinese-title-over-English-body entry as untranslated, which is the
 * opposite of what the badge is for.
 */
function hasChineseVariant(item: AdminRoadmapItem): boolean {
  return item.titleZhTw !== null;
}

export function RoadmapTab() {
  const { t } = useTranslation();
  const dialog = useDialog();

  const roadmapQuery = useAdminRoadmap(true);
  const deleteItem = useDeleteAdminRoadmapItem();
  const reorder = useReorderAdminRoadmap();

  const [formOpen, setFormOpen] = useState(false);
  // An ID, deliberately not a snapshot of the row. This PATCH replaces `en`
  // wholesale and spells "clear the translation" as an explicit null, so
  // saving a snapshot captured before a background refetch would overwrite
  // whatever that refetch brought in. Re-reading from the query keeps the
  // open dialog on the current row.
  const [editingId, setEditingId] = useState<string | null>(null);

  const items = roadmapQuery.data ?? [];
  const editing = items.find((item) => item.id === editingId) ?? null;

  // Reorder sends ids computed from the CURRENT list, so it must be blocked
  // until the list is current again. A second click during the invalidation
  // refetch would compute a swap from stale indices and send a set that still
  // MATCHES the live set — the server accepts it (the guard checks membership,
  // never order) and the stale ordering wins, with no error to catch it.
  // A pending delete is gated for the opposite reason: that id set contains a
  // row on its way out, which is exactly the stale case.
  const listBusy =
    reorder.isPending || deleteItem.isPending || roadmapQuery.isFetching;

  function openCreate() {
    setEditingId(null);
    setFormOpen(true);
  }

  function openEdit(item: AdminRoadmapItem) {
    setEditingId(item.id);
    setFormOpen(true);
  }

  async function move(index: number, direction: -1 | 1) {
    const ids = reorderedIds(items, index, direction);
    if (ids === null) return;
    try {
      await reorder.mutateAsync(ids);
    } catch (error) {
      if (isStaleReorder(error)) {
        // Never retry this body — it describes a list that no longer exists.
        // Refetch and tell the admin why their click did nothing.
        await roadmapQuery.refetch();
        await dialog.alert(
          t('admin.roadmapReorderStale'),
          t('admin.roadmapReorderStaleTitle'),
        );
        return;
      }
      await dialog.error(
        t(roadmapErrorKey(error)),
        t('admin.roadmapActionFailed'),
      );
    }
  }

  async function remove(item: AdminRoadmapItem) {
    const confirmed = await dialog.confirm(
      t('admin.roadmapDeleteConfirm', { title: item.titleEn }),
      t('admin.roadmapDeleteTitle'),
    );
    if (!confirmed) return;
    try {
      await deleteItem.mutateAsync(item.id);
    } catch (error) {
      await dialog.error(
        t(roadmapErrorKey(error)),
        t('admin.roadmapActionFailed'),
      );
    }
  }

  if (roadmapQuery.isError) {
    return (
      <ErrorState
        onRetry={() => void roadmapQuery.refetch()}
        code={errorReferenceCode(roadmapQuery.error)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-fg-muted max-w-xl">
          {t('admin.roadmapIntro')}
        </p>
        <Button onClick={openCreate} className="gap-1.5 shrink-0">
          <Plus className="w-4 h-4" />
          {t('admin.roadmapCreate')}
        </Button>
      </div>

      {roadmapQuery.isLoading ? (
        <div className="space-y-2" aria-hidden="true">
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="h-20 rounded-xl bg-surface-sunken animate-pulse"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        // EmptyState, matching the four sibling admin tabs. (Its two
        // hardcoded grey text colours were swapped for theme tokens in this
        // change — they were invisible on a dark card, in those tabs as much
        // as this one.)
        <EmptyState
          icon={Map}
          title={t('admin.roadmapEmptyTitle')}
          description={t('admin.roadmapEmptyBody')}
          actionLabel={t('admin.roadmapCreate')}
          onAction={openCreate}
        />
      ) : (
        /* Every control here is icon-only and repeats per row, so the row's
           title rides in each aria-label — "Move up" alone tells a screen
           reader nothing about WHICH entry moves. */
        <ol role="list" className="space-y-2">
          {items.map((item, index) => (
            <li key={item.id}>
              <Card className="p-3.5">
                {/* Stacks on a phone: the reorder/edit controls move under the
                    content rather than squeezing it into a sliver. */}
                <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg break-words">
                        {item.titleEn}
                      </span>
                      {item.isPublished ? (
                        <Badge variant="outline">
                          {t('admin.roadmapPublishedBadge')}
                        </Badge>
                      ) : (
                        <Badge variant="secondary">
                          {t('admin.roadmapDraftBadge')}
                        </Badge>
                      )}
                      {!hasChineseVariant(item) && (
                        // Shown, not silent: a missing zh-TW variant means
                        // Chinese readers see English, and the API's null is
                        // the only honest signal of that.
                        <Badge variant="outline" className="gap-1 font-normal">
                          <Languages className="w-3 h-3" />
                          {t('admin.roadmapMissingZh')}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-fg-muted">
                      {/* No date is a real state — say so rather than showing
                          a blank cell the reader has to interpret. */}
                      {item.timeLabelEn ?? t('admin.roadmapNoTimeLabel')}
                    </div>
                    {/* Nothing at all for a title-only entry: an empty
                        paragraph would still claim its margin, and a dash or
                        "no description" would invent a state the row does not
                        have. */}
                    {item.descriptionEn !== null && (
                      <p className="mt-1.5 text-sm text-fg-muted line-clamp-2 whitespace-pre-wrap break-words">
                        {item.descriptionEn}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0 self-end sm:self-start">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('admin.roadmapMoveUpOf', {
                        title: item.titleEn,
                      })}
                      disabled={index === 0 || listBusy}
                      onClick={() => void move(index, -1)}
                    >
                      <ArrowUp className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('admin.roadmapMoveDownOf', {
                        title: item.titleEn,
                      })}
                      disabled={index === items.length - 1 || listBusy}
                      onClick={() => void move(index, 1)}
                    >
                      <ArrowDown className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('admin.roadmapEditOf', {
                        title: item.titleEn,
                      })}
                      onClick={() => openEdit(item)}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('admin.roadmapDeleteOf', {
                        title: item.titleEn,
                      })}
                      disabled={listBusy}
                      onClick={() => void remove(item)}
                    >
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ol>
      )}

      <RoadmapFormDialog
        open={formOpen}
        item={editing}
        onClose={() => setFormOpen(false)}
      />
    </div>
  );
}
