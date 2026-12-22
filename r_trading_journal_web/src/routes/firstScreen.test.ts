import { describe, expect, it } from 'vitest';
import { firstScreenFiles } from './firstScreen';

describe('firstScreenFiles', () => {
  it.each([
    // Signed out: the front page, whatever the address (the router sends
    // every other page to /login, which is the front page too).
    ['/', false, ['landing']],
    ['/login', false, ['landing']],
    ['/reset-password', false, ['landing']],
    ['/positions', false, ['landing']],
    ['/settings/profile', false, ['landing']],
    // The legal page is public, signed in or not.
    ['/legal', false, ['legal']],
    ['/privacy', false, ['legal']],
    ['/terms', true, ['legal']],
    // Signed in: always the core file, plus the page's own file.
    ['/', true, ['core']],
    ['/positions', true, ['core']],
    ['/login', true, ['core']],
    ['/reset-password', true, ['core']],
    ['/transactions', true, ['core', 'transactions']],
    ['/fx-conversions', true, ['core', 'fx-conversions']],
    ['/broker-sync', true, ['core', 'broker-sync']],
    ['/tools', true, ['core', 'tools']],
    // Not the Tools page: the match is on the whole first part of the path.
    ['/developer-tools', true, ['core', 'developer-tools']],
    ['/settings/timezone', true, ['core', 'settings']],
    ['/import', true, ['core', 'import']],
    ['/no-such-page', true, ['core']],
    ['/Settings/Profile', true, ['core', 'settings']],
    ['/LEGAL', false, ['legal']],
  ] as const)('%s (signed in: %s) → %j', (path, signedIn, expected) => {
    expect(firstScreenFiles(path, signedIn)).toEqual(expected);
  });
});
