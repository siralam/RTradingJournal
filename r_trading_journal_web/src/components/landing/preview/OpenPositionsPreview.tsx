import type { ReactNode } from 'react';
import type { OpenPosition, Tag } from '../../../types';
import { Card } from '../../ds';
import { OpenPositionCard } from '../../positions/OpenPositionCard';
import { PositionTable } from '../../positions/PositionTable';
import { DemoData } from '../demo/DemoData';
import { getDemoAccount } from '../demo/demoLedger';
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';

// Phone-sized screens get the app's phone cards, drawn about phone wide.
// Bigger screens get the whole desktop table, drawn at about its real size
// (these feature boxes are as wide as the page).
const WIDTHS: PreviewWidths = {
  phone: 400,
  small: 400,
  tablet: 1180,
  desktop: 1180,
};

const noop = () => {};
const NO_SELECTION = new Set<string>();

/**
 * A picture of the app's open positions list, with demo account positions
 * and nothing clickable. Like the positions page, it shows table rows from Tailwind
 * `md` (768px) up and cards below it.
 */
export function OpenPositionsPreview({
  label,
  positions,
  phonePositions = positions,
  tags = [],
  header,
}: {
  /** What the picture shows, for screen readers. */
  label: string;
  positions: OpenPosition[];
  /** The cards shown on a phone, when fewer than the rows fit better. */
  phonePositions?: OpenPosition[];
  tags?: Tag[];
  /** Drawn above the list, such as the NAV. */
  header?: ReactNode;
}) {
  const { baseCurrency, fxRates } = getDemoAccount();

  return (
    <PreviewFrame label={label} widths={WIDTHS}>
      <DemoData>
        <div className="flex flex-col gap-3 bg-bg-page p-4">
          {header}

          {/* Desktop: table rows. */}
          <Card flush className="hidden overflow-hidden md:block">
            <PositionTable
              positions={positions}
              tags={tags}
              baseCurrency={baseCurrency}
              fxRates={fxRates}
              selectedIds={NO_SELECTION}
              onToggleSelect={noop}
              selectAllChecked={false}
              onSelectAllChange={noop}
              onView={noop}
              onAddTransaction={noop}
              sortBy={null}
              sortDir="desc"
              onSortChange={noop}
              onPerfCycle={noop}
              onNavCycle={noop}
              deltaMode="pct"
              onToggleDeltaMode={noop}
            />
          </Card>

          {/* Phone: cards. */}
          <div className="flex flex-col gap-3 md:hidden">
            {phonePositions.map((position) => (
              <OpenPositionCard
                key={position.id}
                position={position}
                tags={tags}
                baseCurrency={baseCurrency}
                fxRates={fxRates}
                deltaMode="pct"
                onToggleDeltaMode={noop}
                onView={noop}
                onAddTransaction={noop}
                onDelete={noop}
              />
            ))}
          </div>
        </div>
      </DemoData>
    </PreviewFrame>
  );
}
