import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tag } from '../../../types';
import { DEMO_TAGS } from './demoAccount';

/**
 * The demo account's tags, with their names in the current language. The
 * ONE place tag ids and colours become `Tag`s: the shared query cache and
 * the pictures' props both use it, so they always agree.
 */
export function demoTags(translate: (key: string) => string): Tag[] {
  return DEMO_TAGS.map(({ id, nameKey, color }) => ({
    id,
    name: translate(nameKey),
    color,
    createdAt: '2024-01-01T00:00:00.000Z',
  }));
}

/** The demo tags in the current language, the same as in the cache. */
export function useDemoTags(): Tag[] {
  const { t } = useTranslation();
  return useMemo(() => demoTags((key) => t(key)), [t]);
}
