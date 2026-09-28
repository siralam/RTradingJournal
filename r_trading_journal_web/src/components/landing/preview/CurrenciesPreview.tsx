import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavHead } from '../../dashboard/NavHead';
import { formatCurrency } from '../../../utils/calculations';
import { keepVisible } from '../../../utils/masking';
import { OpenPositionsPreview } from './OpenPositionsPreview';
import { SAMPLE_CURRENCY } from './sampleDashboard';
import { sampleCurrencyPositions } from './sampleCurrencyPositions';
import { SAMPLE_NAV } from './sampleRiskTrades';

/**
 * The "Hold 7+ currencies, see one total" picture, from the app's own
 * components with sample data: the NAV in US dollars on top, and positions
 * in yen, Hong Kong dollars, euros and US dollars below it. Each P&L shows in
 * US dollars with its own currency under it, and % of NAV compares them all.
 */
export function CurrenciesPreview() {
  const { t } = useTranslation();
  const [positions] = useState(sampleCurrencyPositions);
  // Sample data is not the visitor's money, so it is never hidden.
  const nav = keepVisible(formatCurrency(SAMPLE_NAV, SAMPLE_CURRENCY));

  return (
    <OpenPositionsPreview
      label={t('landing.previewCurrencies', { nav })}
      positions={positions}
      // A phone leaves out the last card (the US dollar one), so the
      // picture is not too long.
      phonePositions={positions.slice(0, -1)}
      header={
        <NavHead
          value={nav}
          currency={SAMPLE_CURRENCY}
          // A picture that says "2 h ago" looks stale.
          relativeTime={t('dashboard.justNow')}
        />
      }
    />
  );
}
