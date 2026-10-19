import { useTranslation } from 'react-i18next';
import { getDemoAccount, pickById } from '../demo/demoLedger';
import { OpenPositionsPreview } from './OpenPositionsPreview';

/**
 * Yen, Hong Kong dollars, euros, then US dollars last: it is the base
 * currency, so its row is the only one with no second (own-currency) P&L.
 */
const POSITION_IDS = [
  'demo-sony',
  'demo-tencent',
  'demo-asml',
  'demo-nvda-trend',
];

/**
 * The "Assets in 7+ currencies" picture, from the app's own
 * components on the demo account: positions in yen, Hong Kong dollars,
 * euros and US dollars. Each P&L shows in US dollars with its own currency
 * under it, and % of NAV compares them all.
 */
export function CurrenciesPreview() {
  const { t } = useTranslation();
  const account = getDemoAccount();
  const positions = pickById(account.openPositions, POSITION_IDS);

  return (
    <OpenPositionsPreview
      label={t('landing.previewCurrencies')}
      positions={positions}
      // A phone leaves out the last card (the US dollar one), so the
      // picture is not too long.
      phonePositions={positions.slice(0, -1)}
    />
  );
}
