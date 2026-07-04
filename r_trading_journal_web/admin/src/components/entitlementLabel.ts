import type { TFunction } from 'i18next';

/**
 * Human label for an entitlement key. Known keys get a translated label; an
 * unknown key (added to the code catalog later) falls back to the raw key so
 * the catalog-driven editor never hides an ability it can edit.
 * i18next reserves "." as a path separator, so keys are flattened with "_".
 */
export function entitlementLabel(t: TFunction, key: string): string {
  return t(`admin.ent_${key.replace(/\./g, '_')}`, { defaultValue: key });
}
