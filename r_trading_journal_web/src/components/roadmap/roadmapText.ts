import { FALLBACK_LANGUAGE } from '../../i18n';
import type { RoadmapItem } from '../../types';

/**
 * Picks the language variant to render, falling back to `en`.
 *
 * The API deliberately sends both variants raw and resolves nothing
 * (`API_CONTRACTS.md`, convention #15), so this is the single place the choice
 * is made. Keeping it here — pure, and tested — is what stops the rule from
 * being re-implemented slightly differently in each of the three fields.
 *
 * On the wire, "not translated" is always `null`: the admin write path
 * normalises blank input away and a DB CHECK constraint backs that up. The
 * blank test below is therefore defence, not a second definition — if a blank
 * ever did reach the client, showing an empty title would be worse than
 * showing the English one.
 *
 * Deliberately asymmetric: only the zh-TW side is tested. `en` is the LAST
 * resort — there is no third variant to fall back to — so whatever it holds
 * is what renders, and a null en field means the entry genuinely does not
 * have that piece. Do not "fix" the asymmetry by adding an en-side guard;
 * there is nothing for it to choose between.
 */
function pick(en: string, zhTw: string | null): string;
function pick(en: string | null, zhTw: string | null): string | null;
function pick(en: string | null, zhTw: string | null): string | null {
  if (zhTw !== null && zhTw.trim() !== '') return zhTw;
  return en;
}

/**
 * Which stored variant the active language should read.
 *
 * Anchored to the app's fallback language rather than to a `zh` prefix test.
 * A prefix test happens to be right today — `src/i18n` normalises every
 * browser tag down to `en` or `zh-TW` before init — but it claims EVERY `zh-*`
 * tag, so adding `zh-CN` later would silently serve Simplified readers
 * Traditional prose with no fallback, while the rest of the app chrome
 * localised correctly. Asking "is this the fallback language?" stays true
 * whatever else is added, because the stored columns are exactly
 * `en` + `zh-TW` and anything that is not the former reads the latter.
 */
function readsFallbackVariant(language: string): boolean {
  const base = language.toLowerCase().split('-')[0];
  return base === FALLBACK_LANGUAGE.toLowerCase().split('-')[0];
}

export interface LocalizedRoadmapItem {
  id: string;
  /** `null` = this entry has no date. Render NO label, never a placeholder. */
  timeLabel: string | null;
  title: string;
  /** `null` = a title-only entry. Render NO paragraph, never a placeholder. */
  description: string | null;
}

/** Resolves one item's three fields against the active language. */
export function localizeRoadmapItem(
  item: RoadmapItem,
  language: string,
): LocalizedRoadmapItem {
  if (readsFallbackVariant(language)) {
    return {
      id: item.id,
      timeLabel: item.timeLabelEn,
      title: item.titleEn,
      description: item.descriptionEn,
    };
  }

  return {
    id: item.id,
    // Each field falls back independently: a partially translated item shows
    // its Chinese title beside its English body rather than reverting whole.
    timeLabel: pick(item.timeLabelEn, item.timeLabelZhTw),
    title: pick(item.titleEn, item.titleZhTw),
    description: pick(item.descriptionEn, item.descriptionZhTw),
  };
}
