import { apiErrorCode } from '@/utils/api';

/**
 * Maps a failed roadmap request to a translation key.
 *
 * Switches on the backend's machine-readable `errorCode`, NEVER on
 * `error.message`: that text is English-only and is not written for display,
 * so leaking it puts an English sentence into a zh-TW dialog and breaks
 * convention #6. Same rule, and the same reason, as `supportErrors.ts`.
 *
 * Reading the code goes through the shared `apiErrorCode` helper rather than
 * a hand-written property access. The body lives on `ApiError.details`; an
 * invented `error.data.errorCode` type-checks (both sides are structurally
 * `unknown`-ish) and silently returns undefined forever, which is exactly how
 * the stale-reorder recovery came to be dead code.
 */
export function roadmapErrorKey(error: unknown): string {
  switch (apiErrorCode(error)) {
    case 'ROADMAP_FULL':
      return 'admin.roadmapFull';
    case 'ROADMAP_REORDER_STALE':
      return 'admin.roadmapReorderStale';
    default:
      return 'admin.roadmapSaveFailed';
  }
}

/** True when the server says this tab's list no longer matches the live one. */
export function isStaleReorder(error: unknown): boolean {
  return apiErrorCode(error) === 'ROADMAP_REORDER_STALE';
}
