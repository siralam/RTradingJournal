import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tag } from '../../types';
import { formatCurrency, formatPercent } from '../../utils/calculations';
import { Card, TagChip, MeterBar, resolveTagColors } from '../ds';
import {
  computeTagExposure,
  type TagExposureInput,
  type TagExposureRow,
} from './tagExposure';
import { useMasking } from '../../masking-context';

interface TagExposureCardProps {
  positions: readonly TagExposureInput[];
  tags: Tag[];
  /** Portfolio base currency (every value here is server-converted to it). */
  currency: string;
}

function TagExposureRowItem({
  row,
  currency,
}: {
  row: TagExposureRow;
  currency: string;
}) {
  const { t } = useTranslation();
  const { mask } = useMasking();
  const { fill } = resolveTagColors(row.tag.color, row.tag.name);
  return (
    <div className="ds-tag-exposure-row">
      <TagChip
        label={row.tag.name}
        color={row.tag.color}
        className="ds-tag-exposure-chip"
      />
      <span className="ds-tag-exposure-count">
        {t('dashboard.positionCount', { count: row.positionCount })}
      </span>
      <MeterBar
        fraction={row.barFraction}
        color={fill}
        className="ds-tag-exposure-bar"
      />
      <span className="ds-tag-exposure-value">
        {mask(formatCurrency(row.value, currency, { minDp: 0, maxDp: 0 }))}
      </span>
      <span className="ds-tag-exposure-pct">
        {formatPercent(row.percentOfNav, {
          minDp: 1,
          maxDp: 1,
          showPositiveSign: false,
        })}
      </span>
    </div>
  );
}

/**
 * "Exposure by tag" dashboard section, per Dashboard.html `.db-tags-card`:
 * one row per tag — chip · position count · bar (vs the largest tag) ·
 * base-currency value · % of NAV. Multi-tag positions count once per tag,
 * so rows overlap by design (bars, never a pie). Renders nothing when no
 * open position carries a tag.
 */
export function TagExposureCard({
  positions,
  tags,
  currency,
}: TagExposureCardProps) {
  const { t } = useTranslation();
  // `null` = a live price is missing, so the tag sums are not computable
  // (the server serves null mark-to-market, never a fabricated 0).
  const rows = useMemo(
    () => computeTagExposure(positions, tags),
    [positions, tags],
  );

  if (rows !== null && rows.length === 0) return null;
  // In the unavailable state, only show the card shell when it would have had
  // content — i.e. at least one open position carries a known (live) tag.
  if (rows === null) {
    const tagIds = new Set(tags.map((tag) => tag.id));
    const hasTaggedPositions = positions.some((p) =>
      p.tags.some((id) => tagIds.has(id)),
    );
    if (!hasTaggedPositions) return null;
  }

  return (
    <Card
      flush
      className="px-5 pt-[18px] pb-4"
      role="region"
      aria-label={t('dashboard.exposureByTag')}
    >
      <div className="ds-tag-exposure-head">
        <h2 className="ds-tag-exposure-title">
          {t('dashboard.exposureByTag')}
        </h2>
        <span className="ds-tag-exposure-note">
          {t('dashboard.exposureByTagNote')}
        </span>
      </div>
      {rows === null ? (
        <p className="ds-tag-exposure-unavailable">
          {t('dashboard.exposureByTagUnavailable')}
        </p>
      ) : (
        <div className="ds-tag-exposure-rows">
          {rows.map((row) => (
            <TagExposureRowItem
              key={row.tag.id}
              row={row}
              currency={currency}
            />
          ))}
        </div>
      )}
    </Card>
  );
}
