import type { QueryClient, QueryKey } from '@tanstack/react-query';
import i18n from '../../../i18n';
import { queryKeys } from '../../../hooks/queryKeys';
import type { UserSettings } from '../../../types';
import { createSampleQueryClient, sameKey } from '../preview/sampleQueryClient';
import { DEMO_BENCHMARKS, DEMO_TAGS } from './demoAccount';
import { getDemoAccount, resetDemoAccountForTests } from './demoLedger';
import { demoTags } from './demoTags';

const translate = (key: string) => i18n.t(key);

/**
 * The demo account's answer to a query the pictures' components make, or
 * `undefined` for a query it does not know (the cache then shows an
 * error, and never calls the server). The dates come from the key itself,
 * so any range a chart asks for gets an answer.
 */
export function demoAnswer(key: QueryKey): unknown {
  const account = getDemoAccount();
  if (sameKey(key, queryKeys.tags.all)) return demoTags(translate);
  if (sameKey(key, queryKeys.userSettings.all)) {
    const settings: UserSettings = {
      currency: account.baseCurrency,
      rPercentage: account.rPercentage,
      reachedAiUsageCap: false,
      isAdmin: false,
      attachmentsEnabled: false,
      preferredLanguage: null,
      theme: null,
      timezone: 'UTC',
      displayName: '',
    };
    return settings;
  }

  const params = key[key.length - 1] as Record<string, unknown> | undefined;
  if (typeof params !== 'object' || params === null) return undefined;
  const { from, to, tag, symbols } = params;
  if (typeof from !== 'string' || typeof to !== 'string') return undefined;
  if (sameKey(key, queryKeys.portfolio.navHistory({ from, to }))) {
    return account.navHistory(from, to);
  }
  if (
    typeof tag === 'string' &&
    DEMO_TAGS.some((t) => t.id === tag) &&
    sameKey(key, queryKeys.portfolio.basketHistory({ from, to, tag }))
  ) {
    return account.basketHistory(tag, from, to);
  }
  // A benchmark the demo has no prices for is unknown too, so the chart
  // shows its error instead of quietly leaving the line out.
  if (
    Array.isArray(symbols) &&
    symbols.every(
      (s) =>
        typeof s === 'string' &&
        (DEMO_BENCHMARKS as readonly string[]).includes(s),
    ) &&
    sameKey(key, queryKeys.benchmarkHistory.byWindow({ symbols, from, to }))
  ) {
    return account.benchmarkHistory(symbols, from, to);
  }
  return undefined;
}

let client: QueryClient | null = null;

/** Puts the tag names of the new language into the cache. */
const syncTagNames = () => {
  client?.setQueryData(queryKeys.tags.all, demoTags(translate));
};

/**
 * The ONE query cache every front page picture shares, made on first use.
 * It is the only thing that writes the tag names into the cache: when the
 * language changes, it puts in the new names, so every picture shows them.
 */
export function getDemoQueryClient(): QueryClient {
  if (!client) {
    client = createSampleQueryClient(demoAnswer);
    i18n.on('languageChanged', syncTagNames);
  }
  return client;
}

/** Tests only: start again with a new account and a new cache. */
export function resetDemoForTests(): void {
  if (client) {
    i18n.off('languageChanged', syncTagNames);
    client.clear();
    client = null;
  }
  resetDemoAccountForTests();
}
