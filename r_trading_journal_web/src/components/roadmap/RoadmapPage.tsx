import { useTranslation } from 'react-i18next';
import { Map } from 'lucide-react';
import { useRoadmap } from '../../hooks';
import { errorReferenceCode } from '../../utils/api';
import { ErrorState } from '../ErrorState';
import { Card } from '../ds';
import { localizeRoadmapItem } from './roadmapText';

/**
 * The row grid, shared by the skeleton and the real rows.
 *
 * The one thing those two must agree on: change the time column's width or
 * the gutter in one and not the other, and the layout jumps on load — which
 * is precisely what the skeleton exists to prevent.
 */
const ROW_GRID =
  'grid grid-cols-[auto_1fr] md:grid-cols-[8.5rem_auto_1fr] gap-x-4 md:gap-x-6';

/**
 * Loading placeholder shaped like the timeline, so the layout does not jump
 * when the real rows arrive.
 */
function RoadmapSkeleton() {
  return (
    <div className="space-y-8" aria-hidden="true">
      {[0, 1, 2].map((row) => (
        <div key={row} className={ROW_GRID}>
          <div className="hidden md:flex justify-end pt-1">
            <div className="h-4 w-20 rounded bg-surface-sunken animate-pulse" />
          </div>
          <div className="flex justify-center">
            <div className="w-2.5 h-2.5 mt-1.5 rounded-full bg-surface-sunken animate-pulse" />
          </div>
          <div className="space-y-2 pb-2">
            <div className="h-4 w-40 rounded bg-surface-sunken animate-pulse" />
            <div className="h-3 w-full max-w-md rounded bg-surface-sunken animate-pulse" />
            <div className="h-3 w-2/3 max-w-sm rounded bg-surface-sunken animate-pulse" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The product roadmap: a read-only timeline, newest/nearest at the top.
 *
 * Static by design — no filters, no expand/collapse, no links. The only
 * interaction on the page is the retry button in the error state, because a
 * dead-end error screen would be worse.
 *
 * The rendering rule this page owes the API contract: every string below is
 * rendered as TEXT. Never `dangerouslySetInnerHTML`, never
 * `<Trans components={...}>` (which DOES interpret markup), never
 * auto-linkified. `roadmapPlainText.test.ts` enforces it.
 */
export function RoadmapPage() {
  const { t, i18n } = useTranslation();
  const roadmapQuery = useRoadmap();

  const items = (roadmapQuery.data ?? []).map((item) =>
    localizeRoadmapItem(item, i18n.language),
  );

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <header className="flex items-center gap-2.5">
        <Map className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-fg">
            {t('roadmap.title')}
          </h1>
          <p className="text-sm text-fg-muted">{t('roadmap.subtitle')}</p>
        </div>
      </header>

      <Card className="p-5 md:p-7">
        {roadmapQuery.isLoading ? (
          <RoadmapSkeleton />
        ) : roadmapQuery.isError ? (
          <ErrorState
            onRetry={() => void roadmapQuery.refetch()}
            code={errorReferenceCode(roadmapQuery.error)}
            inTable
          />
        ) : items.length === 0 ? (
          /* The DS placeholder classes directly, matching the ErrorState
             above and the rest of the user app (`PositionState` is the other
             user of this pattern, but it is positions-specific — its variants
             tint the figure for open vs closed screens, and one state with no
             actions does not justify bending it). The admin app uses
             `EmptyState` instead; each app stays internally consistent. */
          <div className="ds-pstate ds-pstate--in-table">
            <div className="ds-pstate-figure ds-pstate-figure--brand">
              <Map className="h-6 w-6" />
            </div>
            <div className="ds-pstate-title">{t('roadmap.emptyTitle')}</div>
            <div className="ds-pstate-sub">{t('roadmap.emptyDescription')}</div>
          </div>
        ) : (
          /* `role="list"` is not redundant: Tailwind's Preflight sets
             `list-style: none`, and Safari/VoiceOver then drops the list role
             and the item count — the very thing the <ol> is here to convey. */
          <ol role="list">
            {items.map((item, index) => (
              <li
                key={item.id}
                // `group` so the children below can react to THIS item being
                // the last one. A bare `last:` on a child asks whether that
                // CHILD is its parent's last element, which is a different
                // question and is always true (or always false) here.
                className={`group ${ROW_GRID}`}
              >
                {/* Desktop: the time sits in its own column, right-aligned
                    against the rail. Rendered twice across the two
                    breakpoints rather than repositioned, because the mobile
                    layout needs it INSIDE the content column; the hidden copy
                    is display:none, so nothing is announced twice.

                    An undated entry renders no LABEL — the element below is
                    an empty grid spacer holding the column open so the row
                    stays aligned with its dated neighbours. Nothing visible,
                    and nothing invented: no "TBD", no dash. */}
                {item.timeLabel === null ? (
                  <div className="hidden md:block" />
                ) : (
                  <div
                    data-testid="roadmap-time-desktop"
                    className="hidden md:block pt-0.5 text-right text-sm font-medium text-fg-muted tabular-nums break-words"
                  >
                    {item.timeLabel}
                  </div>
                )}

                {/* The rail. `before` draws the connecting line, suppressed on
                    the LAST ITEM (via the group) so the line stops at the
                    final dot instead of trailing past it. Drawn per-item
                    rather than as one absolutely positioned line spanning the
                    <ol>, which cannot know where the last dot is. */}
                <div
                  className="relative flex justify-center before:absolute before:left-1/2 before:-translate-x-1/2 before:top-4 before:bottom-0 before:w-px before:bg-border group-last:before:hidden"
                  aria-hidden="true"
                >
                  <span
                    className={`mt-1.5 w-2.5 h-2.5 rounded-full ring-4 ring-surface ${
                      index === 0 ? 'bg-primary' : 'bg-border'
                    }`}
                  />
                </div>

                <div className="pb-8 group-last:pb-0 min-w-0">
                  {/* Mobile: no room for a side column, so the time becomes a
                      caption above the title. Absent renders NOTHING — an
                      empty element would leave a hole, and a placeholder
                      would invent a date the entry does not have. */}
                  {item.timeLabel !== null && (
                    <div
                      data-testid="roadmap-time-mobile"
                      className="md:hidden text-xs font-medium text-fg-muted tabular-nums mb-0.5 break-words"
                    >
                      {item.timeLabel}
                    </div>
                  )}
                  <h2 className="text-base font-semibold text-fg break-words">
                    {item.title}
                  </h2>
                  {/* A title-only entry renders NOTHING here — not an empty
                      paragraph, which would still take its top margin and
                      open a gap the reader has to interpret.

                      `break-words` is not cosmetic: `whitespace-pre-wrap`
                      alone lets one long unbroken token (a URL, a pasted
                      hash) overflow the column and push a phone into
                      horizontal scroll. */}
                  {item.description !== null && (
                    <p className="mt-1 text-sm text-fg-muted whitespace-pre-wrap break-words">
                      {item.description}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
