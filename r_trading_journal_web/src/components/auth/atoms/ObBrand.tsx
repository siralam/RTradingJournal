import { BrandMark } from '../../ds';

/**
 * Brand row that sits at the top of every onboarding card screen.
 * Logo glyph + product name. Pure presentational, no props. Reuses the
 * canonical `BrandMark` so the logo stays defined in exactly one place.
 */
export function ObBrand() {
  return (
    <div className="mb-6 flex items-center gap-2.5">
      <BrandMark size={22} />
      <span className="text-base font-bold tracking-tight">
        R Trading Journal
      </span>
    </div>
  );
}
