import { findEocd, usesZip64 } from './zip-central-directory';

/** Build a 22-byte EOCD record (+ optional trailing comment). */
function eocd(opts?: {
  totalEntries?: number;
  cdSize?: number;
  cdOffset?: number;
  comment?: Buffer;
}): Buffer {
  const comment = opts?.comment ?? Buffer.alloc(0);
  const b = Buffer.alloc(22 + comment.length);
  b.writeUInt32LE(0x06054b50, 0);
  b.writeUInt16LE(opts?.totalEntries ?? 1, 8);
  b.writeUInt16LE(opts?.totalEntries ?? 1, 10);
  b.writeUInt32LE(opts?.cdSize ?? 0, 12);
  b.writeUInt32LE(opts?.cdOffset ?? 0, 16);
  b.writeUInt16LE(comment.length, 20);
  comment.copy(b, 22);
  return b;
}

describe('findEocd', () => {
  it('finds an EOCD at the end of the buffer', () => {
    expect(findEocd(eocd())).toBe(0);
  });

  it('finds an EOCD after a prefix', () => {
    expect(findEocd(Buffer.concat([Buffer.alloc(10), eocd()]))).toBe(10);
  });

  it('accepts an EOCD whose declared comment length lands exactly at the end', () => {
    expect(findEocd(eocd({ comment: Buffer.from('hello') }))).toBe(0);
  });

  it('rejects a displaced EOCD (trailing bytes make the comment length wrong)', () => {
    // The EOCD declares comment length 0, but there are trailing bytes after it,
    // so it does not land at the buffer end → not a valid EOCD.
    expect(findEocd(Buffer.concat([eocd(), Buffer.from('garbage')]))).toBe(-1);
  });

  it('returns -1 for a buffer with no EOCD signature', () => {
    expect(findEocd(Buffer.alloc(40))).toBe(-1);
  });

  it('returns -1 for a buffer shorter than an EOCD record', () => {
    expect(findEocd(Buffer.alloc(10))).toBe(-1);
  });
});

describe('usesZip64', () => {
  it('is false for a normal EOCD', () => {
    expect(usesZip64(eocd(), 0)).toBe(false);
  });

  it('detects the 0xFFFF total-entries sentinel', () => {
    expect(usesZip64(eocd({ totalEntries: 0xffff }), 0)).toBe(true);
  });

  it('detects the 0xFFFFFFFF central-directory-size sentinel', () => {
    expect(usesZip64(eocd({ cdSize: 0xffffffff }), 0)).toBe(true);
  });

  it('detects the 0xFFFFFFFF central-directory-offset sentinel', () => {
    expect(usesZip64(eocd({ cdOffset: 0xffffffff }), 0)).toBe(true);
  });

  it('detects the ZIP64 EOCD locator signature before the EOCD', () => {
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0); // ZIP64 EOCD locator signature
    const buf = Buffer.concat([locator, eocd()]);
    expect(usesZip64(buf, 20)).toBe(true);
  });
});
