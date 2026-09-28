import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tag } from '../../../types';
import { OpenPositionsPreview } from './OpenPositionsPreview';
import {
  SAMPLE_STRATEGY_TAGS,
  sampleStrategyPositions,
} from './sampleStrategyPositions';

/**
 * The "One ticker, many strategies" picture, from the app's own components
 * with sample data: three NVDA positions side by side, a strong hold, a trend
 * trade and a swing trade, each with its own tag, cost, stop and
 * result.
 */
export function StrategiesPreview() {
  const { t } = useTranslation();
  const [positions] = useState(sampleStrategyPositions);
  const tags = useMemo<Tag[]>(
    () =>
      SAMPLE_STRATEGY_TAGS.map(({ id, nameKey, color }) => ({
        id,
        name: t(nameKey),
        color,
        createdAt: '2024-01-01T00:00:00.000Z',
      })),
    [t],
  );
  const [strongHold, trend, swing] = tags.map((tag) => tag.name);

  return (
    <OpenPositionsPreview
      label={t('landing.previewStrategies', { strongHold, trend, swing })}
      positions={positions}
      tags={tags}
    />
  );
}
