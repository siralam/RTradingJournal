import { useTranslation } from 'react-i18next';
import type { DemoTagId } from '../demo/demoAccount';
import { useDemoTags } from '../demo/demoTags';
import { getDemoAccount, pickById } from '../demo/demoLedger';
import { OpenPositionsPreview } from './OpenPositionsPreview';

/** Longest held first. */
const POSITION_IDS = [
  'demo-nvda-strong-hold',
  'demo-nvda-trend',
  'demo-nvda-swing',
];

/**
 * The "One ticker, many strategies" picture, from the app's own components
 * on the demo account: three NVDA positions side by side, a strong hold, a
 * trend trade and a swing trade, each with its own tag, cost, stop and
 * result.
 */
export function StrategiesPreview() {
  const { t } = useTranslation();
  const tags = useDemoTags();
  const positions = pickById(getDemoAccount().openPositions, POSITION_IDS);
  const name = (id: DemoTagId) => tags.find((tag) => tag.id === id)!.name;

  return (
    <OpenPositionsPreview
      label={t('landing.previewStrategies', {
        strongHold: name('demo-tag-strong-hold'),
        trend: name('demo-tag-trend'),
        swing: name('demo-tag-swing'),
      })}
      positions={positions}
      tags={tags}
    />
  );
}
