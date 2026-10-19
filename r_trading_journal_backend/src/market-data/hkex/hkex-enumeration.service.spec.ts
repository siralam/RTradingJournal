import { Logger } from '@nestjs/common';
import { HkexEnumerationService } from './hkex-enumeration.service';
import { PrismaService } from '../../prisma/prisma.service';

/** Wrap sheet XML into a minimal single-entry (STORED) `.xlsx` buffer. */
function buildXlsx(sheetXml: string): Buffer {
  const name = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');
  const data = Buffer.from(sheetXml, 'utf8');

  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 8); // method STORED
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);

  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 10); // method STORED
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42); // local header offset
  name.copy(central, 46);

  const localBlock = Buffer.concat([local, data]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(localBlock.length, 16);
  return Buffer.concat([localBlock, central, eocd]);
}

const cell = (ref: string, text: string) =>
  `<x:c r="${ref}" t="inlineStr"><x:is><x:t>${text}</x:t></x:is></x:c>`;
const rowXml = (n: number, cells: string) => `<x:row r="${n}">${cells}</x:row>`;
const SHEET = `<?xml version="1.0"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${
  rowXml(
    3,
    cell('A3', 'Stock Code') +
      cell('B3', 'Name of Securities') +
      cell('C3', 'Category') +
      cell('D3', 'Trading Currency'),
  ) +
  rowXml(
    4,
    cell('A4', '00700') +
      cell('B4', 'TENCENT') +
      cell('C4', 'Equity') +
      cell('D4', 'HKD'),
  ) +
  rowXml(
    5,
    cell('A5', '80700') +
      cell('B5', 'TENCENT-R') +
      cell('C5', 'Equity') +
      cell('D5', 'RMB'),
  ) +
  rowXml(
    6,
    cell('A6', '99001') +
      cell('B6', 'A WARRANT') +
      cell('C6', 'Derivative Warrants') +
      cell('D6', 'HKD'),
  )
}</x:sheetData></x:worksheet>`;

function mockFetchXlsx(buf: Buffer) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers: {
      get: (h: string) =>
        h.toLowerCase() === 'content-length' ? String(buf.length) : null,
    },
    arrayBuffer: () => Promise.resolve(new Uint8Array(buf).buffer),
  }) as unknown as typeof fetch;
}

type CreateManyArg = { data: unknown[]; skipDuplicates: boolean };

describe('HkexEnumerationService', () => {
  let service: HkexEnumerationService;
  let prisma: {
    exchange: { findUnique: jest.Mock };
    stockAsset: { createMany: jest.Mock };
  };
  const origFetch = global.fetch;

  beforeEach(() => {
    prisma = {
      exchange: { findUnique: jest.fn() },
      stockAsset: { createMany: jest.fn() },
    };
    service = new HkexEnumerationService(prisma as unknown as PrismaService);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => {
    global.fetch = origFetch;
    jest.restoreAllMocks();
  });

  it('maps in-scope seeds and inserts them under the HK exchange id', async () => {
    prisma.exchange.findUnique.mockResolvedValue({ id: 'hk-exchange-id' });
    prisma.stockAsset.createMany.mockResolvedValue({ count: 2 });
    mockFetchXlsx(buildXlsx(SHEET));

    await service.enumerateHkUniverse();

    expect(prisma.stockAsset.createMany).toHaveBeenCalledTimes(1);
    const arg = (
      prisma.stockAsset.createMany.mock.calls as [CreateManyArg][]
    )[0][0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data).toEqual([
      {
        canonicalSymbol: '700.HK',
        name: 'TENCENT',
        currency: 'HKD',
        exchangeId: 'hk-exchange-id',
      },
      {
        canonicalSymbol: '80700.HK',
        name: 'TENCENT-R',
        currency: 'CNY',
        exchangeId: 'hk-exchange-id',
      },
    ]);
    // the Derivative Warrant (99001) is out of scope → not inserted
  });

  it('does nothing when the HK exchange is not seeded', async () => {
    prisma.exchange.findUnique.mockResolvedValue(null);
    mockFetchXlsx(buildXlsx(SHEET));

    await service.enumerateHkUniverse();

    expect(global.fetch).not.toHaveBeenCalled();
    expect(prisma.stockAsset.createMany).not.toHaveBeenCalled();
  });

  it('logs and returns on a non-OK HTTP response (no insert)', async () => {
    prisma.exchange.findUnique.mockResolvedValue({ id: 'hk-exchange-id' });
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 503 }) as unknown as typeof fetch;

    await service.enumerateHkUniverse();

    expect(prisma.stockAsset.createMany).not.toHaveBeenCalled();
  });

  it('logs and returns when the download throws (no insert)', async () => {
    prisma.exchange.findUnique.mockResolvedValue({ id: 'hk-exchange-id' });
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('network down')) as unknown as typeof fetch;

    await service.enumerateHkUniverse();

    expect(prisma.stockAsset.createMany).not.toHaveBeenCalled();
  });

  it('logs and returns when the file cannot be parsed (no insert)', async () => {
    prisma.exchange.findUnique.mockResolvedValue({ id: 'hk-exchange-id' });
    mockFetchXlsx(Buffer.from('this is not a zip'));

    await service.enumerateHkUniverse();

    expect(prisma.stockAsset.createMany).not.toHaveBeenCalled();
  });

  it('skips a re-entrant run (guard)', async () => {
    (service as unknown as { isEnumerating: boolean }).isEnumerating = true;

    await service.enumerateHkUniverse();

    expect(prisma.exchange.findUnique).not.toHaveBeenCalled();
  });

  it('does not insert when no in-scope securities are found', async () => {
    prisma.exchange.findUnique.mockResolvedValue({ id: 'hk-exchange-id' });
    const onlyOutOfScope = `<?xml version="1.0"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${
      rowXml(
        3,
        cell('A3', 'Stock Code') +
          cell('B3', 'Name of Securities') +
          cell('C3', 'Category') +
          cell('D3', 'Trading Currency'),
      ) +
      rowXml(
        4,
        cell('A4', '90000') +
          cell('B4', 'A WARRANT') +
          cell('C4', 'Derivative Warrants') +
          cell('D4', 'HKD'),
      )
    }</x:sheetData></x:worksheet>`;
    mockFetchXlsx(buildXlsx(onlyOutOfScope));

    await service.enumerateHkUniverse();

    expect(prisma.stockAsset.createMany).not.toHaveBeenCalled();
  });

  it('does not insert when the file exceeds the size cap (content-length)', async () => {
    prisma.exchange.findUnique.mockResolvedValue({ id: 'hk-exchange-id' });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (h: string) =>
          h.toLowerCase() === 'content-length' ? '999999999' : null,
      },
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    }) as unknown as typeof fetch;

    await service.enumerateHkUniverse();

    expect(prisma.stockAsset.createMany).not.toHaveBeenCalled();
  });
});
