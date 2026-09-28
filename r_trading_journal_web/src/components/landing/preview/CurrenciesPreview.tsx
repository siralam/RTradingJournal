import { useTranslation } from 'react-i18next';
import { NavHead } from '../../dashboard/NavHead';
import { formatCurrency } from '../../../utils/calculations';
import { keepVisible } from '../../../utils/masking';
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
 * The "Hold 7+ currencies, see one total" picture, from the app's own
 * components on the demo account: the NAV in US dollars on top, and
 * positions in yen, Hong Kong dollars, euros and US dollars below it. Each
 * P&L shows in US dollars with its own currency under it, and % of NAV
 * compares them all.
 */
export function CurrenciesPreview() {
  const { t } = useTranslation();
  const account = getDemoAccount();
  const positions = pickById(account.openPositions, POSITION_IDS);
  // The demo is not the visitor's money, so it is never hidden.
  const nav = keepVisible(
    formatCurrency(account.metrics.nav, account.baseCurrency),
  );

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
          currency={account.baseCurrency}
          // A picture that says "2 h ago" looks stale.
          relativeTime={t('dashboard.justNow')}
        />
      }
    />
  );
}
