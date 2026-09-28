import { useTranslation } from 'react-i18next';
import {
  AssetTypePicker,
  CustomAssetFields,
  StepHeading,
} from '../../positions/PositionFormParts';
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

/**
 * The "Stocks, crypto, and everything else" picture: the top of the add
 * position dialog, with Custom picked and a Pokémon card typed in. It uses
 * the dialog's own parts, so it always looks like the real dialog.
 *
 * It loads no data (these parts only show what they are given), so unlike
 * the other previews it needs no sample query cache.
 */
export function AssetsPreview() {
  const { t } = useTranslation();
  const ticker = t('landing.sampleCustomTicker');
  const name = t('landing.sampleCustomName');

  return (
    <PreviewFrame
      label={t('landing.previewAssets', { name })}
      widths={WIDTHS}
      // The form is drawn flat on the card colour, as in the real dialog
      // (its grey buttons would vanish on the page grey).
      className="is-surface"
    >
      {/* Flat, with no dialog card of its own: the feature box is already
          the frame. */}
      <div className="bg-surface px-6 py-5">
        <StepHeading
          step={1}
          title={t('positions.positionDetails')}
          sub={t('positions.positionColSub')}
        />
        <div className="space-y-4">
          <AssetTypePicker value="CUSTOM" onChange={noop} />
          <CustomAssetFields
            ticker={ticker}
            onTickerChange={noop}
            name={name}
            onNameChange={noop}
          />
        </div>
      </div>
    </PreviewFrame>
  );
}
