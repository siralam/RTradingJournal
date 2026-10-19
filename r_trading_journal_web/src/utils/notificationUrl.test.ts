import { describe, expect, it } from 'vitest';
import { classifyNotificationUrl } from './notificationUrl';

describe('classifyNotificationUrl', () => {
  it('classifies app-internal route paths as internal', () => {
    expect(classifyNotificationUrl('/transactions')).toBe('internal');
    expect(classifyNotificationUrl('/')).toBe('internal');
    expect(classifyNotificationUrl('/settings/password')).toBe('internal');
  });

  it('classifies absolute http(s) URLs as external', () => {
    expect(classifyNotificationUrl('https://example.com/a?b=c')).toBe(
      'external',
    );
    expect(classifyNotificationUrl('http://example.com')).toBe('external');
  });

  it('rejects protocol-relative URLs (would escape the app via navigate)', () => {
    expect(classifyNotificationUrl('//evil.com')).toBeNull();
    expect(classifyNotificationUrl('//evil.com/phish')).toBeNull();
  });

  it('rejects non-http(s) schemes and bare hosts (no navigation sink)', () => {
    expect(classifyNotificationUrl('javascript:alert(1)')).toBeNull();
    expect(classifyNotificationUrl('data:text/html,hi')).toBeNull();
    expect(classifyNotificationUrl('ftp://example.com')).toBeNull();
    expect(classifyNotificationUrl('example.com/path')).toBeNull();
    expect(classifyNotificationUrl('HTTPS://example.com')).toBeNull();
    expect(classifyNotificationUrl('')).toBeNull();
  });
});
