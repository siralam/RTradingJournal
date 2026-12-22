import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { parseCliArgs, runCli } from './cli';

function makeMockPrisma() {
  const tx = {
    apiToken: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockImplementation((args: Prisma.ApiTokenCreateArgs) =>
        Promise.resolve({
          id: 'tok-1',
          name: args.data.name,
          tokenPrefix: args.data.tokenPrefix,
          scopes: args.data.scopes,
          lastUsedAt: null,
          expiresAt: args.data.expiresAt ?? null,
          revokedAt: null,
          createdAt: new Date('2026-12-22T00:00:00Z'),
        }),
      ),
    },
  };
  const prisma = {
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: 'u1', email: 'owner@example.com' }),
    },
    apiToken: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
    $disconnect: jest.fn().mockResolvedValue(undefined),
  };
  return { prisma, tx };
}

describe('api-tokens cli', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  it('parses --key value, --key=value, and --help flags', () => {
    const parsed = parseCliArgs([
      'create',
      '--email',
      'Owner@Example.com',
      '--name=antigravity-mcp',
      '--scopes',
      'portfolio:read,export:read',
    ]);
    expect(parsed.command).toBe('create');
    expect(parsed.helpRequested).toBe(false);
    expect(parsed.flags.get('email')).toBe('Owner@Example.com');
    expect(parsed.flags.get('name')).toBe('antigravity-mcp');
    expect(parsed.flags.get('scopes')).toBe('portfolio:read,export:read');

    expect(parseCliArgs(['create', '--help']).helpRequested).toBe(true);
    expect(() => parseCliArgs(['create', 'stray'])).toThrow(
      'Unexpected positional argument',
    );
    expect(() => parseCliArgs(['create', '--email'])).toThrow(
      'Missing value for --email',
    );
  });

  it('rejects unknown commands, flag typos, and --token BEFORE connecting to Postgres', async () => {
    const factory = jest.fn();

    await expect(runCli(['unknown'], factory)).rejects.toThrow(
      'Unknown command',
    );
    await expect(
      runCli(
        [
          'create',
          '--email',
          'owner@example.com',
          '--name',
          'mcp',
          '--scope',
          'portfolio:read',
        ],
        factory,
      ),
    ).rejects.toThrow('Unknown flag --scope');
    await expect(
      runCli(
        [
          'create',
          '--email',
          'owner@example.com',
          '--name',
          'mcp',
          '--expire-days',
          '30',
        ],
        factory,
      ),
    ).rejects.toThrow('Unknown flag --expire-days');
    await expect(
      runCli(
        ['revoke', '--email', 'owner@example.com', '--token', 'rtj_secret'],
        factory,
      ),
    ).rejects.toThrow('Refusing --token');

    expect(factory).not.toHaveBeenCalled();
  });

  it('rejects explicit empty --scopes="" instead of granting all scopes', async () => {
    const { prisma } = makeMockPrisma();
    await expect(
      runCli(
        [
          'create',
          '--email',
          'Owner@Example.com',
          '--name',
          'mcp',
          '--scopes=',
        ],
        () => prisma as unknown as PrismaService,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('creates a token with lowercased email, lists tokens, revokes by id/prefix, and always disconnects', async () => {
    const { prisma } = makeMockPrisma();
    const factory = () => prisma as unknown as PrismaService;

    await runCli(
      [
        'create',
        '--email',
        '  Owner@Example.com ',
        '--name',
        'antigravity-mcp',
        '--scopes',
        'portfolio:read,export:read',
        '--expires-days',
        '30',
      ],
      factory,
    );
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'owner@example.com' },
      select: { id: true, email: true },
    });

    await runCli(['list', '--email', 'owner@example.com'], factory);

    const activeRow = {
      id: 'tok-1',
      name: 'antigravity-mcp',
      tokenPrefix: 'rtj_12345678',
      scopes: ['portfolio:read'],
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: new Date('2026-12-22T00:00:00Z'),
    };
    prisma.apiToken.findFirst
      .mockResolvedValueOnce(activeRow)
      .mockResolvedValueOnce({ ...activeRow, revokedAt: new Date() });
    await runCli(
      ['revoke', '--email', 'owner@example.com', '--id', 'tok-1'],
      factory,
    );

    prisma.apiToken.findMany.mockResolvedValueOnce([{ id: 'tok-1' }]);
    prisma.apiToken.findFirst
      .mockResolvedValueOnce(activeRow)
      .mockResolvedValueOnce({ ...activeRow, revokedAt: new Date() });
    await runCli(
      ['revoke', '--email', 'owner@example.com', '--prefix', 'rtj_1234'],
      factory,
    );

    expect(prisma.$disconnect).toHaveBeenCalledTimes(4);
  });
});
