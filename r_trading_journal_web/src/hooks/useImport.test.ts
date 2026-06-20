import { describe, it, expect } from 'vitest';
import { nextImportPollIntervalMs } from './useImport';

// The poll-stop predicate is the load-bearing bit of `useImportSession`: it must
// keep polling ONLY while a commit is running and stop on every terminal state
// (else a finished/failed import keeps hammering the server).
describe('nextImportPollIntervalMs', () => {
  it('polls while async work runs (VALIDATING / COMMITTING / AI_EXTRACTING)', () => {
    expect(nextImportPollIntervalMs('COMMITTING')).toBe(1500);
    expect(nextImportPollIntervalMs('VALIDATING')).toBe(1500);
    // The AI route's extraction turn is async work too.
    expect(nextImportPollIntervalMs('AI_EXTRACTING')).toBe(1500);
  });

  it('stops on every settled / terminal state', () => {
    expect(nextImportPollIntervalMs('AWAITING_CONFIRMATION')).toBe(false);
    expect(nextImportPollIntervalMs('COMMITTED')).toBe(false);
    expect(nextImportPollIntervalMs('FAILED')).toBe(false);
    expect(nextImportPollIntervalMs('DISCARDED')).toBe(false);
    // AI resting state — has a preview / refusal; not polling.
    expect(nextImportPollIntervalMs('AI_CHATTING')).toBe(false);
  });

  it('stops when there is no data yet (undefined status)', () => {
    expect(nextImportPollIntervalMs(undefined)).toBe(false);
  });
});
