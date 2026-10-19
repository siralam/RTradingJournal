import { parseAdminEmails } from './admin-emails';

describe('parseAdminEmails', () => {
  it('trims, lowercases and drops blanks', () => {
    expect(parseAdminEmails(' Owner@Example.com, ,b@x.io,')).toEqual([
      'owner@example.com',
      'b@x.io',
    ]);
  });

  it('returns no emails when unset or empty', () => {
    expect(parseAdminEmails(undefined)).toEqual([]);
    expect(parseAdminEmails('')).toEqual([]);
  });
});
