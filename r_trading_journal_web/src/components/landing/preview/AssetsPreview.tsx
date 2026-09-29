import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AssetType, StockSymbolSearchMatch } from '../../../types';
import { coinLabel } from '../../../utils/marketData';
import { CryptoCoinSearch } from '../../ds-primitives/crypto-coin-search';
import {
  AssetTypePicker,
  CustomAssetFields,
  ExchangeMatchList,
  FieldLabel,
  StepHeading,
  StockSymbolField,
} from '../../positions/PositionFormParts';
import { DEMO_COINS, DEMO_INSTRUMENTS } from '../demo/demoAccount';
import { DemoData } from '../demo/DemoData';
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';

// The picture is the left half of the add position dialog, so it is drawn
// about as wide as that half is in the app.
const WIDTHS: PreviewWidths = {
  phone: 400,
  small: 440,
  tablet: 440,
  desktop: 440,
};

const noop = () => {};

const STOCK = DEMO_INSTRUMENTS.NVDA;

/**
 * What a symbol search finds for the sample stock: its home exchange
 * (picked) and one more listing, as for most big stocks.
 */
const STOCK_MATCHES: readonly StockSymbolSearchMatch[] = [
  {
    canonicalSymbol: STOCK.ticker,
    displaySymbol: STOCK.ticker,
    description: STOCK.name,
    exchange: {
      id: 'demo-us',
      exchangeCode: 'US',
      name: 'NASDAQ',
      currency: STOCK.currency,
    },
  },
  {
    canonicalSymbol: `${STOCK.ticker}.MX`,
    displaySymbol: `${STOCK.ticker}.MX`,
    description: STOCK.name,
    exchange: {
      id: 'demo-mx',
      exchangeCode: 'MX',
      name: 'Mexican Stock Exchange',
      currency: 'MXN',
    },
  },
];

const ASSET_TYPES: readonly AssetType[] = ['STOCK', 'CRYPTO', 'CUSTOM'];

/**
 * The "Stocks, crypto, and everything else" picture: the top of the add
 * position dialog, with a sample filled in for each asset type. It uses the
 * dialog's own parts, so it always looks like the real dialog.
 *
 * Only the asset type buttons can be used (to see what each type asks
 * for); the fields are a picture. All three types' fields are drawn in the
 * same spot and only the picked one is shown, so the tallest one sets the
 * picture's height and it does not jump when the type changes.
 */
export function AssetsPreview() {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<AssetType>('CUSTOM');

  const fields: Record<AssetType, ReactNode> = {
    STOCK: (
      <>
        <StockSymbolField ticker={STOCK.ticker} onTickerChange={noop} />
        <div>
          <FieldLabel text={t('positions.exchange')} required />
          <ExchangeMatchList
            matches={STOCK_MATCHES}
            selected={STOCK_MATCHES[0]}
            onPick={noop}
            showAll={false}
            onShowAllChange={noop}
          />
        </div>
      </>
    ),
    CRYPTO: (
      <div>
        <FieldLabel text={t('positions.symbol')} required />
        <CryptoCoinSearch onSelect={noop} value={coinLabel(DEMO_COINS[0])} />
      </div>
    ),
    CUSTOM: (
      <CustomAssetFields
        ticker={t('landing.sampleCustomTicker')}
        onTickerChange={noop}
        name={t('landing.sampleCustomName')}
        onNameChange={noop}
      />
    ),
  };

  return (
    <PreviewFrame
      label={t('landing.previewAssets')}
      widths={WIDTHS}
      // The form is drawn flat on the card colour, as in the real dialog
      // (its grey buttons would vanish on the page grey).
      className="is-surface"
      live
    >
      {/* The coin field reads the coin list, so it gets the demo's. */}
      <DemoData>
        {/* Flat, with no dialog card of its own: the feature box is already
            the frame. */}
        <div className="bg-surface px-6 py-5">
          <div inert aria-hidden="true">
            <StepHeading
              step={1}
              title={t('positions.positionDetails')}
              sub={t('positions.positionColSub')}
            />
          </div>
          <div className="space-y-4">
            <div className="lp-preview-live">
              <AssetTypePicker value={picked} onChange={setPicked} />
            </div>
            <div inert aria-hidden="true" className="grid">
              {ASSET_TYPES.map((type) => (
                <div
                  key={type}
                  data-asset-type={type}
                  className="space-y-4 [grid-area:1/1]"
                  style={type === picked ? undefined : { visibility: 'hidden' }}
                >
                  {fields[type]}
                </div>
              ))}
            </div>
          </div>
        </div>
      </DemoData>
    </PreviewFrame>
  );
}
