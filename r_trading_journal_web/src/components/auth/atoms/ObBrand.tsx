/**
 * Brand row that sits at the top of every onboarding card screen.
 * Logo glyph + product name. Pure presentational, no props.
 */
export function ObBrand() {
  return (
    <div className="mb-6 flex items-center gap-2.5">
      <span className="inline-flex text-primary">
        <svg
          width="22"
          height="22"
          viewBox="0 0 32 32"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4 22 C 9 22, 11 6, 16 6 C 21 6, 23 22, 28 22"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="16" cy="14" r="2.4" fill="currentColor" />
        </svg>
      </span>
      <span className="text-base font-bold tracking-tight">
        R Trading Journal
      </span>
    </div>
  );
}
