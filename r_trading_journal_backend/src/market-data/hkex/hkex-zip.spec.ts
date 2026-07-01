import { deflateRawSync } from 'node:zlib';
import { extractZipEntryText, HkexZipError } from './hkex-zip';

interface ZipEntrySpec {
  name: string;
  data: Buffer;
  method: number; // 0 STORED, 8 DEFLATE, other = unsupported (data stored raw)
  /** Override the declared uncompressed size in BOTH headers (to simulate a lie). */
  fakeUncompSize?: number;
  /** Override the compressed size in the CENTRAL header only (to run data past the buffer). */
  fakeCentralCompSize?: number;
  /** Extra-field bytes written to the LOCAL header only (central stays 0). */
  localExtra?: Buffer;
  /** Zero the LOCAL header's crc/sizes (simulates a streamed/data-descriptor entry). */
  zeroLocalSizes?: boolean;
}

/**
 * Build a minimal but valid ZIP, laid out as
 * [local headers + data][central directory][EOCD] so the extractor's
 * `eocd - cdSize` anchor resolves to the start of the central directory.
 * CRC is left 0 (the extractor does not verify it).
 */
function buildZip(entries: ZipEntrySpec[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const comp = e.method === 8 ? deflateRawSync(e.data) : e.data;
    const nameBuf = Buffer.from(e.name, 'utf8');
    const extra = e.localExtra ?? Buffer.alloc(0);
    const uncomp = e.fakeUncompSize ?? e.data.length;

    const local = Buffer.alloc(30 + nameBuf.length + extra.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(e.method, 8);
    local.writeUInt32LE(0, 14); // crc32 (ignored)
    local.writeUInt32LE(e.zeroLocalSizes ? 0 : comp.length, 18);
    local.writeUInt32LE(e.zeroLocalSizes ? 0 : uncomp, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(extra.length, 28);
    nameBuf.copy(local, 30);
    extra.copy(local, 30 + nameBuf.length);

    const localOffset = offset;
    locals.push(local, comp);
    offset += local.length + comp.length;

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(e.method, 10);
    central.writeUInt32LE(0, 16); // crc32
    central.writeUInt32LE(e.fakeCentralCompSize ?? comp.length, 20);
    central.writeUInt32LE(uncomp, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(localOffset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
  }

  const localBlock = Buffer.concat(locals);
  const centralBlock = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBlock.length, 12);
  eocd.writeUInt32LE(localBlock.length, 16);
  return Buffer.concat([localBlock, centralBlock, eocd]);
}

const CAP = 1_000_000;

describe('extractZipEntryText', () => {
  it('extracts a DEFLATE-compressed entry', () => {
    const zip = buildZip([
      { name: 'a.txt', data: Buffer.from('hello'), method: 8 },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: Buffer.from('<root>データ &amp;</root>'),
        method: 8,
      },
    ]);
    expect(extractZipEntryText(zip, 'xl/worksheets/sheet1.xml', CAP)).toBe(
      '<root>データ &amp;</root>',
    );
  });

  it('extracts a STORED (uncompressed) entry', () => {
    const zip = buildZip([
      { name: 'x.xml', data: Buffer.from('plain text'), method: 0 },
    ]);
    expect(extractZipEntryText(zip, 'x.xml', CAP)).toBe('plain text');
  });

  it('picks the correct entry when several exist', () => {
    const zip = buildZip([
      { name: 'first.xml', data: Buffer.from('FIRST'), method: 8 },
      { name: 'second.xml', data: Buffer.from('SECOND'), method: 0 },
      { name: 'third.xml', data: Buffer.from('THIRD'), method: 8 },
    ]);
    expect(extractZipEntryText(zip, 'second.xml', CAP)).toBe('SECOND');
    expect(extractZipEntryText(zip, 'third.xml', CAP)).toBe('THIRD');
  });

  it('finds the data offset from the LOCAL header extra length (differs from central)', () => {
    const zip = buildZip([
      {
        name: 'x.xml',
        data: Buffer.from('OFFSET-OK'),
        method: 0,
        localExtra: Buffer.from([1, 2, 3, 4, 5, 6, 7]), // local extraLen 7, central 0
      },
    ]);
    expect(extractZipEntryText(zip, 'x.xml', CAP)).toBe('OFFSET-OK');
  });

  it('reads compressed size from the CENTRAL directory (zeroed local sizes)', () => {
    // A streamed / data-descriptor entry zeroes the LOCAL size fields; the
    // extractor must use the central compSize (comment in hkex-zip.ts).
    const zip = buildZip([
      {
        name: 'x.xml',
        data: Buffer.from('CENTRAL-SIZE'),
        method: 0,
        zeroLocalSizes: true,
      },
    ]);
    expect(extractZipEntryText(zip, 'x.xml', CAP)).toBe('CENTRAL-SIZE');
  });

  it('throws when the entry is absent', () => {
    const zip = buildZip([
      { name: 'a.xml', data: Buffer.from('a'), method: 8 },
    ]);
    expect(() => extractZipEntryText(zip, 'missing.xml', CAP)).toThrow(
      HkexZipError,
    );
  });

  it('throws on a non-ZIP buffer (no EOCD)', () => {
    expect(() =>
      extractZipEntryText(Buffer.from('not a zip at all'), 'x', CAP),
    ).toThrow(HkexZipError);
  });

  it('rejects an entry whose declared size exceeds the cap', () => {
    const zip = buildZip([
      { name: 'big.xml', data: Buffer.alloc(5000, 65), method: 8 },
    ]);
    expect(() => extractZipEntryText(zip, 'big.xml', 1000)).toThrow(
      /over the 1000-byte cap/,
    );
  });

  it('rejects an inflate bomb: small declared size but inflates past the cap', () => {
    // Declared size (5) passes the cap check; the real DEFLATE stream inflates to
    // 5000 bytes → inflateRawSync maxOutputLength throws → wrapped as HkexZipError.
    const zip = buildZip([
      {
        name: 'bomb.xml',
        data: Buffer.alloc(5000, 65),
        method: 8,
        fakeUncompSize: 5,
      },
    ]);
    expect(() => extractZipEntryText(zip, 'bomb.xml', 1000)).toThrow(
      HkexZipError,
    );
  });

  it('caps a STORED entry on ACTUAL bytes even when the declared size lies', () => {
    const zip = buildZip([
      {
        name: 'lie.xml',
        data: Buffer.alloc(5000, 65),
        method: 0,
        fakeUncompSize: 5,
      },
    ]);
    expect(() => extractZipEntryText(zip, 'lie.xml', 1000)).toThrow(
      /over the 1000-byte cap/,
    );
  });

  it('throws on an unsupported compression method', () => {
    const zip = buildZip([
      { name: 'x.xml', data: Buffer.from('x'), method: 12 },
    ]);
    expect(() => extractZipEntryText(zip, 'x.xml', CAP)).toThrow(
      /unsupported compression method 12/,
    );
  });

  it('throws when the entry data runs past the buffer (corrupt compSize)', () => {
    const zip = buildZip([
      {
        name: 'x.xml',
        data: Buffer.from('short'),
        method: 0,
        fakeCentralCompSize: 999999,
      },
    ]);
    expect(() => extractZipEntryText(zip, 'x.xml', CAP)).toThrow(
      /runs past the buffer/,
    );
  });

  it('rejects a ZIP64 archive (0xFFFF total-entries sentinel in the EOCD)', () => {
    const zip = buildZip([
      { name: 'x.xml', data: Buffer.from('x'), method: 0 },
    ]);
    zip.writeUInt16LE(0xffff, zip.length - 22 + 10); // EOCD total-entries → ZIP64 sentinel
    expect(() => extractZipEntryText(zip, 'x.xml', CAP)).toThrow(/ZIP64/);
  });

  it('throws when the central directory size is larger than the archive', () => {
    const zip = buildZip([
      { name: 'x.xml', data: Buffer.from('x'), method: 0 },
    ]);
    zip.writeUInt32LE(0xffffff, zip.length - 22 + 12); // EOCD cdSize huge → cdStart < 0
    expect(() => extractZipEntryText(zip, 'x.xml', CAP)).toThrow(HkexZipError);
  });
});
