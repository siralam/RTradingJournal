import { describe, it, expect } from 'vitest';
import { nextImportPollIntervalMs } from './useImport';

// The poll-stop predicate is the load-bearing bit of `useImportSession`: it must
// keep polling ONLY while a commit is running and stop on every terminal state
// (else a finished/failed import keeps hammering the server).
describe('nextImportPollIntervalMs', () => {
  it('polls while COMMITTING', () => {
    expect(nextImportPollIntervalMs('COMMITTING')).toBe(1500);
  });

  it('stops on every non-COMMITTING / terminal state', () => {
    expect(nextImportPollIntervalMs('AWAITING_CONFIRMATION')).toBe(false);
    expect(nextImportPollIntervalMs('COMMITTED')).toBe(false);
    expect(nextImportPollIntervalMs('FAILED')).toBe(false);
    expect(nextImportPollIntervalMs('DISCARDED')).toBe(false);
  });

  it('stops when there is no data yet (undefined status)', () => {
    expect(nextImportPollIntervalMs(undefined)).toBe(false);
  });
});
