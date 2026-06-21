import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isPlainDecimalString } from '../common/decimal';

/**
 * The CODE-side catalog of entitlements (RBAC-lite abilities). Role → ability
 * VALUES live in the DB (`Role.entitlements` JSON, runtime-editable via the
 * admin API); this catalog declares which KEYS are valid, their type, how they
 * compose when a user holds several roles, and the default "floor" applied when
 * no role raises them. It is the single source of truth that keeps enforcement
 * type-safe AND validates every admin write (an unknown key or a wrong-typed
 * value is rejected, so a typo can never silently disable a cap). See
 * DECISIONS.md ADR-44.
 *
 * Decimal entitlements are stored and transmitted as decimal STRINGS (the
 * convention-9 decimal contract — never a float).
 */

export type EntitlementType = 'decimal' | 'boolean';

/** How a key combines across the multiple roles a user may hold. */
export type ComposeRule = 'max' | 'or';

export type EntitlementValue = Prisma.Decimal | boolean;

export interface EntitlementDef {
  key: string;
  type: EntitlementType;
  compose: ComposeRule;
  /** Floor value: decimal-string for `decimal`, boolean for `boolean`. */
  default: string | boolean;
}

/** Stable key constants — reference these, never raw strings. */
export const ENTITLEMENT_KEYS = {
  /** The enforced monthly AI spend cap, in USD. */
  AI_MONTHLY_USD_CAP: 'ai.monthlyUsdCap',
  /** Grants access to the admin API (AdminGuard). */
  ACCESS_ADMIN: 'access.admin',
  /** Reserved premium flag — not gating anything yet. */
  FEATURES_PREMIUM: 'features.premium',
} as const;

export const ENTITLEMENT_CATALOG: readonly EntitlementDef[] = [
  {
    key: ENTITLEMENT_KEYS.AI_MONTHLY_USD_CAP,
    type: 'decimal',
    compose: 'max',
    default: '0.20',
  },
  {
    key: ENTITLEMENT_KEYS.ACCESS_ADMIN,
    type: 'boolean',
    compose: 'or',
    default: false,
  },
  {
    key: ENTITLEMENT_KEYS.FEATURES_PREMIUM,
    type: 'boolean',
    compose: 'or',
    default: false,
  },
];

const CATALOG_BY_KEY = new Map<string, EntitlementDef>(
  ENTITLEMENT_CATALOG.map((d) => [d.key, d]),
);

/**
 * Best-effort parse of a stored entitlement value into a Decimal. Stored values
 * are decimal strings (the contract), but we tolerate a number defensively and
 * reject anything unparseable (returns null → the value is ignored, never
 * fabricated). Negative values are rejected (a cap is never negative).
 */
function toDecimalOrNull(raw: unknown): Prisma.Decimal | null {
  let text: string;
  if (typeof raw === 'string') {
    text = raw;
  } else if (typeof raw === 'number' && Number.isFinite(raw)) {
    text = String(raw);
  } else {
    return null;
  }
  let value: Prisma.Decimal;
  try {
    value = new Prisma.Decimal(text);
  } catch {
    return null;
  }
  if (!value.isFinite() || value.isNegative()) return null;
  return value;
}

/**
 * Compose the effective entitlements from the JSON of every role a user holds.
 * Pure (no DB) so it is trivially unit-tested. Numeric keys take the MAX across
 * roles (most generous), booleans take the OR; both start from the catalog
 * default floor. Unknown/malformed values in a role's JSON are skipped — they
 * can only ever RAISE the floor, never lower it.
 */
export function composeEntitlements(
  roleEntitlements: ReadonlyArray<Record<string, unknown>>,
): Map<string, EntitlementValue> {
  const result = new Map<string, EntitlementValue>();
  for (const def of ENTITLEMENT_CATALOG) {
    if (def.type === 'decimal') {
      let acc = new Prisma.Decimal(def.default as string);
      for (const ent of roleEntitlements) {
        const value = toDecimalOrNull(ent[def.key]);
        if (value && value.greaterThan(acc)) acc = value;
      }
      result.set(def.key, acc);
    } else {
      let acc = def.default as boolean;
      for (const ent of roleEntitlements) {
        if (ent[def.key] === true) acc = true;
      }
      result.set(def.key, acc);
    }
  }
  return result;
}

/**
 * Validate + normalize an entitlements object coming from the admin API before
 * it is persisted to a Role. Rejects unknown keys and wrong-typed values
 * (BadRequestException). Returns a clean object safe to store as Prisma JSON.
 */
export function validateEntitlements(
  input: unknown,
): Record<string, string | boolean> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException('entitlements must be a JSON object');
  }
  const out: Record<string, string | boolean> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const def = CATALOG_BY_KEY.get(key);
    if (!def) {
      throw new BadRequestException(`Unknown entitlement key: ${key}`);
    }
    if (def.type === 'decimal') {
      if (!isPlainDecimalString(value)) {
        throw new BadRequestException(
          `Entitlement ${key} must be a plain decimal string`,
        );
      }
      if (new Prisma.Decimal(value).isNegative()) {
        throw new BadRequestException(
          `Entitlement ${key} must not be negative`,
        );
      }
      out[key] = value;
    } else {
      if (typeof value !== 'boolean') {
        throw new BadRequestException(`Entitlement ${key} must be a boolean`);
      }
      out[key] = value;
    }
  }
  return out;
}
