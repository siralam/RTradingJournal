import { seconds } from '@nestjs/throttler';

/**
 * The named rate-limit windows registered globally in AppModule.
 *
 * This lives apart from AppModule so tests can assert that a route's
 * `@Throttle({ <name>: ... })` names a throttler that actually exists. That
 * check matters because ThrottlerGuard iterates the REGISTERED throttlers and
 * looks up per-name overrides: an entry naming an unregistered throttler is
 * discarded with no error and no log, leaving the route silently unlimited.
 */
export const THROTTLER_DEFINITIONS = [
  // Burst guard: short, tight window for hot endpoints.
  { name: 'short', ttl: seconds(60), limit: 10 },
  // Sustained guard: longer window for password-reset enumeration, and for
  // per-account budgets that are measured in hours (see SupportController).
  { name: 'sustained', ttl: seconds(15 * 60), limit: 5 },
] as const;

export type ThrottlerName = (typeof THROTTLER_DEFINITIONS)[number]['name'];

export const THROTTLER_NAMES: readonly string[] = THROTTLER_DEFINITIONS.map(
  (t) => t.name,
);
