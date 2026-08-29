/**
 * Whether `AuthenticatedLayout` should render its generic mobile page heading
 * for a route.
 *
 * The heading exists because the desktop nav names the current page and the
 * mobile nav is hidden behind a drawer. Some routes lead with a heading of
 * their own, and a second generic one above it reads as a stacked duplicate —
 * visually, and worse for a screen reader, which announces the page name twice
 * in the wrong order.
 *
 * Extracted from the layout so the rule is a testable value rather than a
 * condition buried in JSX. The caller decides what to do with the answer.
 */
export function showsGenericMobileHeading(pathname: string): boolean {
  // Dashboard: no page title at all, on mobile as on desktop. The nav already
  // names it, the first-run takeover leads with its own headline, and the page
  // keeps an `sr-only` h1 for the document outline.
  if (pathname === '/') return false;
  // Settings owns its own mobile heading (a section picker).
  if (pathname.startsWith('/settings')) return false;
  // Transactions renders its own mobile title, paired with the sort control.
  if (pathname.startsWith('/transactions')) return false;
  return true;
}
