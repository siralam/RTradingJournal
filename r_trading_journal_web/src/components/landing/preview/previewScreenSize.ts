import { useSyncExternalStore } from 'react';

/**
 * A number for each real screen size. The app's layout switches with the
 * REAL screen width (its CSS breakpoints: Tailwind `sm` 640px, `md` 768px,
 * `lg` 1024px, plus a few `max-width: 640px` rules), so a preview picks its
 * drawing per screen size too.
 */
export interface PreviewWidths {
  /** Under 640px. */
  phone: number;
  /** 640px to 767px (a phone on its side, a narrow window). */
  small: number;
  /** 768px to 1023px. */
  tablet: number;
  /** 1024px and up. */
  desktop: number;
}

export type ScreenSize = keyof PreviewWidths;

// Largest first: the first one that matches wins.
const SCREEN_QUERIES: ReadonlyArray<[ScreenSize, string]> = [
  ['desktop', '(min-width: 1024px)'],
  ['tablet', '(min-width: 768px)'],
  ['small', '(min-width: 640px)'],
];

function readScreenSize(): ScreenSize {
  const match = SCREEN_QUERIES.find(([, q]) => window.matchMedia(q).matches);
  return match ? match[0] : 'phone';
}

function subscribeToScreenSize(onChange: () => void): () => void {
  const lists = SCREEN_QUERIES.map(([, q]) => window.matchMedia(q));
  lists.forEach((list) => list.addEventListener('change', onChange));
  return () =>
    lists.forEach((list) => list.removeEventListener('change', onChange));
}

/** The real screen's size, kept up to date as the window is resized. */
export function usePreviewScreenSize(): ScreenSize {
  return useSyncExternalStore(
    subscribeToScreenSize,
    readScreenSize,
    () => 'desktop' as const,
  );
}
