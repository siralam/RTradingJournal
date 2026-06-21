import ExcelJS from 'exceljs';
import { inspectZip, ZipInspectError } from './zip-inspect';

const GENEROUS = {
  maxEntries: 1024,
  maxDeclaredUncompressedBytes: 50 * 1024 * 1024,
};

/** A real, minimal .xlsx (a genuine multi-entry zip) for the happy path. */
async function makeXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('S');
  ws.addRow(['a', 'b']);
  ws.addRow([1, 2]);
  return (await wb.xlsx.writeBuffer()) as unknown as Buffer;
}

/** Build a bare 22-byte End-Of-Central-Directory record. */
function makeEocd(o: {
  totalEntries: number;
  cdSize: number;
  cdOffset: number;
}): Buffer {
  const b = Buffer.alloc(22);
  b.writeUInt32LE(0x06054b50, 0);
  b.writeUInt16LE(o.totalEntries & 0xffff, 8);
  b.writeUInt16LE(o.totalEntries & 0xffff, 10);
  b.writeUInt32LE(o.cdSize >>> 0, 12);
  b.writeUInt32LE(o.cdOffset >>> 0, 16);
  b.writeUInt16LE(0, 20); // comment length
  return b;
}

/** A bare 46-byte central-directory header declaring the given uncompressed size. */
function makeCdh(uncompressedSize: number): Buffer {
  const cdh = Buffer.alloc(46);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt32LE(uncompressedSize >>> 0, 24);
  return cdh;
}

/** One central-directory header (empty name/extra/comment) + a matching EOCD. */
function makeZipWithEntry(uncompressedSize: number): Buffer {
  return Buffer.concat([
    makeCdh(uncompressedSize),
    makeEocd({ totalEntries: 1, cdSize: 46, cdOffset: 0 }),
  ]);
}

/**
 * The prepended-prefix attack: a small-size DECOY central-directory header sits
 * at the raw `cdOffset` (0), while the REAL header — the one the EOCD anchors to
 * at `eocd - cdSize` — declares a huge size. A walk that trusts `cdOffset` reads
 * the decoy (size 1) and passes; an EOCD-anchored walk reads the real (huge) one.
 */
function makePrefixDecoyZip(realSize: number): Buffer {
  const decoy = makeCdh(1); // at offset 0 == raw cdOffset
  const real = makeCdh(realSize); // at offset 46 == eocd - cdSize
  return Buffer.concat([
    decoy,
    real,
    makeEocd({ totalEntries: 1, cdSize: 46, cdOffset: 0 }),
  ]);
}

/** A ZIP64 EOCD locator (sig only) sitting in the 20 bytes before the EOCD. */
function makeZip64LocatorBuf(): Buffer {
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  return Buffer.concat([
    locator,
    makeEocd({ totalEntries: 0, cdSize: 0, cdOffset: 0 }),
  ]);
}

describe('inspectZip', () => {
  it('accepts a real xlsx and returns its entry count + summed uncompressed size', async () => {
    const result = inspectZip(await makeXlsx(), GENEROUS);
    expect(result.entryCount).toBeGreaterThan(0);
    expect(result.totalUncompressedBytes).toBeGreaterThan(0);
  });

  it('rejects a buffer that is not a zip (no EOCD)', () => {
    expect(() =>
      inspectZip(Buffer.from('this is not a zip'), GENEROUS),
    ).toThrow(ZipInspectError);
    try {
      inspectZip(Buffer.from('this is not a zip'), GENEROUS);
    } catch (e) {
      expect((e as ZipInspectError).code).toBe('NOT_A_ZIP');
    }
  });

  it('rejects when the declared uncompressed total exceeds the cap', async () => {
    const xlsx = await makeXlsx();
    try {
      inspectZip(xlsx, { maxEntries: 1024, maxDeclaredUncompressedBytes: 1 });
      throw new Error('expected a throw');
    } catch (e) {
      expect((e as ZipInspectError).code).toBe('DECLARED_SIZE_TOO_LARGE');
    }
  });

  it('rejects an archive with more entries than allowed', async () => {
    const xlsx = await makeXlsx();
    try {
      inspectZip(xlsx, { maxEntries: 0, maxDeclaredUncompressedBytes: 1e9 });
      throw new Error('expected a throw');
    } catch (e) {
      expect((e as ZipInspectError).code).toBe('TOO_MANY_ENTRIES');
    }
  });

  it('rejects a ZIP64 EOCD (0xFFFF total-entries sentinel)', () => {
    const buf = makeEocd({ totalEntries: 0xffff, cdSize: 0, cdOffset: 0 });
    try {
      inspectZip(buf, GENEROUS);
      throw new Error('expected a throw');
    } catch (e) {
      expect((e as ZipInspectError).code).toBe('ZIP64_UNSUPPORTED');
    }
  });

  it('rejects a ZIP64 central-directory entry (0xFFFFFFFF size sentinel)', () => {
    try {
      inspectZip(makeZipWithEntry(0xffffffff), GENEROUS);
      throw new Error('expected a throw');
    } catch (e) {
      expect((e as ZipInspectError).code).toBe('ZIP64_UNSUPPORTED');
    }
  });

  it('rejects a truncated central directory (declared entry past the buffer)', () => {
    // EOCD declares one entry at offset 0, but there is no CDH there.
    const buf = makeEocd({ totalEntries: 1, cdSize: 46, cdOffset: 0 });
    try {
      inspectZip(buf, GENEROUS);
      throw new Error('expected a throw');
    } catch (e) {
      expect((e as ZipInspectError).code).toBe('NOT_A_ZIP');
    }
  });

  it('sums a single declared entry under the cap without throwing', () => {
    const result = inspectZip(makeZipWithEntry(100), GENEROUS);
    expect(result.entryCount).toBe(1);
    expect(result.totalUncompressedBytes).toBe(100);
  });

  it('reads the EOCD-anchored CD, not a decoy at the raw cdOffset (prefix attack)', () => {
    // A walk that trusted `cdOffset` would read the decoy (size 1); anchoring to
    // `eocd - cdSize` reads the real header (size 10_000_000), matching jszip.
    const result = inspectZip(makePrefixDecoyZip(10_000_000), GENEROUS);
    expect(result.totalUncompressedBytes).toBe(10_000_000);
  });

  it('rejects the prefix-decoy archive when the REAL declared size exceeds the cap', () => {
    try {
      inspectZip(makePrefixDecoyZip(10_000_000), {
        maxEntries: 1024,
        maxDeclaredUncompressedBytes: 1_000_000,
      });
      throw new Error('expected a throw');
    } catch (e) {
      expect((e as ZipInspectError).code).toBe('DECLARED_SIZE_TOO_LARGE');
    }
  });

  it('rejects a ZIP64 EOCD locator (signature before the EOCD)', () => {
    try {
      inspectZip(makeZip64LocatorBuf(), GENEROUS);
      throw new Error('expected a throw');
    } catch (e) {
      expect((e as ZipInspectError).code).toBe('ZIP64_UNSUPPORTED');
    }
  });

  it('throws a clean ZipInspectError (never a RangeError) on adversarial buffers', () => {
    const buffers = [
      Buffer.alloc(0),
      Buffer.alloc(10), // shorter than a minimal EOCD
      makeEocd({ totalEntries: 5, cdSize: 0xffffff, cdOffset: 0 }), // cdSize > eocd
      makeEocd({ totalEntries: 3, cdSize: 0, cdOffset: 0xfffffffe }), // wild cdOffset
    ];
    for (const buf of buffers) {
      expect(() => inspectZip(buf, GENEROUS)).toThrow(ZipInspectError);
    }
  });
});
