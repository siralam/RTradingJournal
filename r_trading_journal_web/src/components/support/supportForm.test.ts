import { describe, expect, it } from 'vitest';
import {
  CONTENT_MAX,
  TITLE_MAX,
  countCodePoints,
  rejectScreenshot,
} from './supportForm';

/**
 * The counting unit is the whole point of this module: the client counter,
 * `class-validator`'s @MaxLength and Postgres `varchar(n)` must all agree, or
 * the form either blocks text the server would accept or offers text it will
 * reject.
 */
describe('countCodePoints', () => {
  it('counts plain text the obvious way', () => {
    expect(countCodePoints('hello')).toBe(5);
  });

  it('counts a non-BMP emoji as ONE, not two', () => {
    // `'😀'.length` is 2 (UTF-16 code units). The server counts code points,
    // so a naive counter would report double and cut the user off at half the
    // real limit.
    expect('😀'.length).toBe(2);
    expect(countCodePoints('😀')).toBe(1);
  });

  it('counts a ZWJ family emoji as five, not one', () => {
    // Grapheme counting (Intl.Segmenter) would say 1 — wrong in the UNSAFE
    // direction, letting the user submit text the server then rejects.
    expect(countCodePoints('👩‍👩‍👧')).toBe(5);
  });

  it('lets 120 emoji fit a 120-code-point title', () => {
    expect(countCodePoints('😀'.repeat(TITLE_MAX))).toBe(TITLE_MAX);
  });

  it('counts combining marks separately, as the server does', () => {
    expect(countCodePoints('e\u0301')).toBe(2);
  });
});

describe('rejectScreenshot', () => {
  const file = (bytes: number, type: string) =>
    new File([new Uint8Array(bytes)], 'shot.png', { type });

  it('accepts the image types the server accepts', () => {
    expect(rejectScreenshot(file(10, 'image/png'))).toBeNull();
    expect(rejectScreenshot(file(10, 'image/jpeg'))).toBeNull();
    expect(rejectScreenshot(file(10, 'image/webp'))).toBeNull();
  });

  it('rejects a file over the size cap before it is uploaded', () => {
    // Saves the user a 5 MiB round-trip; the server re-checks regardless.
    expect(rejectScreenshot(file(5 * 1024 * 1024 + 1, 'image/png'))).toBe(
      'TOO_LARGE',
    );
  });

  it('accepts a file exactly at the cap', () => {
    expect(rejectScreenshot(file(5 * 1024 * 1024, 'image/png'))).toBeNull();
  });

  it('rejects types the server would refuse, including SVG', () => {
    // SVG is XML that can carry script — never an accepted "image" here.
    expect(rejectScreenshot(file(10, 'image/svg+xml'))).toBe('WRONG_TYPE');
    expect(rejectScreenshot(file(10, 'image/gif'))).toBe('WRONG_TYPE');
    expect(rejectScreenshot(file(10, 'application/pdf'))).toBe('WRONG_TYPE');
  });

  it('rejects a file the browser could not type at all', () => {
    expect(rejectScreenshot(file(10, ''))).toBe('WRONG_TYPE');
  });

  it('checks size before type, so a huge non-image reads as too large', () => {
    // Either message is truthful; pinning the order keeps the copy stable.
    expect(rejectScreenshot(file(6 * 1024 * 1024, 'application/pdf'))).toBe(
      'TOO_LARGE',
    );
  });
});

describe('limits', () => {
  it('mirrors the server caps exactly', () => {
    // These are duplicated across the wire by necessity; if the server's
    // support.constants.ts changes, this is the reminder to follow.
    expect(TITLE_MAX).toBe(120);
    expect(CONTENT_MAX).toBe(4000);
  });
});
