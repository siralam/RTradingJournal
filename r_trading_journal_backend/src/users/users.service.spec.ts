import { Test, TestingModule } from '@nestjs/testing';
import type { Prisma } from '@prisma/client';
import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { RolesService } from '../admin/roles.service';
import {
  DEFAULT_PORTFOLIO_NAME,
  SUPPORTED_CURRENCIES,
} from '../portfolio/constants';

/**
 * Focused coverage for the journal-timezone seeding added with the
 * browser-tz-at-signup feature. The canonicalisation itself lives in (and is
 * tested by) `common/utils/timezone.spec.ts`; here we assert UsersService.create
 * threads the value onto `UserSettings.create` and OMITS it (→ schema UTC
 * default) when absent / invalid — never fabricating a tz.
 */
describe('UsersService.create — journal timezone seeding', () => {
  let service: UsersService;

  type TxClient = {
    user: { create: jest.Mock };
    userSettings: { create: jest.Mock };
    portfolio: { create: jest.Mock };
  };
  const userSettingsCreate = jest.fn();
  const prisma = {
    user: { findUnique: jest.fn(), create: jest.fn() },
    userSettings: { create: userSettingsCreate },
    portfolio: { create: jest.fn() },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'u1', email: 'a@b.com' });
    userSettingsCreate.mockResolvedValue({});
    prisma.portfolio.create.mockResolvedValue({});
    prisma.$transaction.mockImplementation((fn: (t: TxClient) => unknown) =>
      fn(prisma as unknown as TxClient),
    );
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: RolesService,
          useValue: { grantSignupRoles: jest.fn() },
        },
      ],
    }).compile();
    service = moduleRef.get(UsersService);
  });

  const settingsData = (): Record<string, unknown> =>
    (userSettingsCreate.mock.calls[0] as [{ data: Record<string, unknown> }])[0]
      .data;

  it('seeds UserSettings.timezone from a valid browser tz', async () => {
    await service.create({
      email: 'a@b.com',
      password: 'Passw0rd!',
      timezone: 'Asia/Hong_Kong',
    });
    expect(settingsData().timezone).toBe('Asia/Hong_Kong');
  });

  it('canonicalises a non-canonical tz alias before storing it', async () => {
    await service.create({
      email: 'a@b.com',
      password: 'Passw0rd!',
      timezone: 'US/Eastern',
    });
    expect(settingsData().timezone).toBe('America/New_York');
  });

  it('omits timezone (→ schema UTC default) for an invalid tz', async () => {
    await service.create({
      email: 'a@b.com',
      password: 'Passw0rd!',
      timezone: 'Foo/Bar',
    });
    expect(settingsData()).not.toHaveProperty('timezone');
  });

  it('omits timezone when none is supplied', async () => {
    await service.create({ email: 'a@b.com', password: 'Passw0rd!' });
    expect(settingsData()).not.toHaveProperty('timezone');
  });
});

/**
 * Lowercase-email invariant (defense-in-depth): `User.email` is stored
 * lowercase (DB CHECK constraint); the service must normalize on both the
 * write and the lookup so a caller that bypasses the DTO-level @Transform
 * can neither store a mixed-case row nor miss an existing one.
 */
describe('UsersService — lowercase email invariant', () => {
  let service: UsersService;

  type TxClient = {
    user: { create: jest.Mock };
    userSettings: { create: jest.Mock };
    portfolio: { create: jest.Mock };
  };
  const prisma = {
    user: { findUnique: jest.fn(), create: jest.fn() },
    userSettings: { create: jest.fn() },
    portfolio: { create: jest.fn() },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'u1', email: 'a@b.com' });
    prisma.userSettings.create.mockResolvedValue({});
    prisma.portfolio.create.mockResolvedValue({});
    prisma.$transaction.mockImplementation((fn: (t: TxClient) => unknown) =>
      fn(prisma as unknown as TxClient),
    );
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
        { provide: RolesService, useValue: { grantSignupRoles: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(UsersService);
  });

  it('create stores the email trimmed + lowercased', async () => {
    await service.create({ email: '  User@Example.COM ', password: 'Pw0rd!x' });
    const createArgs = (
      prisma.user.create.mock.calls as [{ data: { email: string } }][]
    )[0][0];
    expect(createArgs.data.email).toBe('user@example.com');
  });

  it('create checks duplicates against the lowercased email', async () => {
    await service.create({ email: 'User@Example.COM', password: 'Pw0rd!x' });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'user@example.com' },
    });
  });

  it('create derives the default display name from the normalized email', async () => {
    await service.create({ email: 'User@Example.COM', password: 'Pw0rd!x' });
    const createArgs = (
      prisma.user.create.mock.calls as [{ data: { name: string } }][]
    )[0][0];
    expect(createArgs.data.name).toBe('user');
  });

  it('findByEmail lowercases the lookup key', async () => {
    await service.findByEmail('  User@Example.COM ');
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'user@example.com' },
    });
  });
});

/**
 * Direct coverage of the shared seeding helper — THE single definition of
 * "what a fully-formed account consists of", composed by both signup paths
 * (`UsersService.create` above, and `GoogleAuthService.resolveSignIn`'s
 * new-user branch, whose spec only asserts the delegation params). What the
 * two paths do differently rides in as params: the Google path passes a null
 * password and the raw (uncanonicalised) browser tz.
 */
describe('UsersService.seedAccountDefaults — shared signup seeding', () => {
  let service: UsersService;
  const grantSignupRoles = jest.fn();
  const txMocks = {
    user: { create: jest.fn() },
    userSettings: { create: jest.fn() },
    portfolio: { create: jest.fn() },
  };
  const tx = txMocks as unknown as Prisma.TransactionClient;

  beforeEach(async () => {
    jest.clearAllMocks();
    txMocks.user.create.mockResolvedValue({ id: 'u-new', email: 'new@b.c' });
    txMocks.userSettings.create.mockResolvedValue({});
    txMocks.portfolio.create.mockResolvedValue({});
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        // The helper only touches the caller-supplied tx, never the
        // injected client — an empty PrismaService stub proves it.
        { provide: PrismaService, useValue: {} },
        { provide: RolesService, useValue: { grantSignupRoles } },
      ],
    }).compile();
    service = moduleRef.get(UsersService);
  });

  it('returns the created User row', async () => {
    const created = await service.seedAccountDefaults(tx, {
      email: 'new@b.c',
      password: 'hashed-pw',
      name: 'New',
    });
    expect(created).toEqual({ id: 'u-new', email: 'new@b.c' });
  });

  it('re-normalizes the email (trim + lowercase) as defense-in-depth', async () => {
    // Callers pass pre-normalized emails today; the helper re-normalizes so
    // a future caller (new identity provider) can't hit the DB CHECK
    // constraint with a mixed-case/whitespace value as a raw 500.
    await service.seedAccountDefaults(tx, {
      email: '  Mixed@Case.COM ',
      password: null,
      name: 'New',
    });
    expect(txMocks.user.create).toHaveBeenCalledWith({
      data: { email: 'mixed@case.com', password: null, name: 'New' },
    });
  });

  it('stores a null password for a federated-only account', async () => {
    await service.seedAccountDefaults(tx, {
      email: 'new@b.c',
      password: null,
      name: 'New',
    });
    // password must be EXPLICITLY null (federated account, no local
    // credential yet) — not omitted.
    expect(txMocks.user.create).toHaveBeenCalledWith({
      data: { email: 'new@b.c', password: null, name: 'New' },
    });
  });

  it('seeds one zero Balance row per supported currency on the default portfolio', async () => {
    await service.seedAccountDefaults(tx, {
      email: 'new@b.c',
      password: 'hashed-pw',
      name: 'New',
    });
    const args = (
      txMocks.portfolio.create.mock.calls as [Prisma.PortfolioCreateArgs][]
    )[0][0];
    expect(args.data.userId).toBe('u-new');
    expect(args.data.name).toBe(DEFAULT_PORTFOLIO_NAME);
    const balances = (
      args.data.balances as {
        create: { currency: string; amount: string }[];
      }
    ).create;
    // The eager rows are what lets the balance write hooks run a bare atomic
    // update — a missing row would be a hard failure later.
    expect(balances).toHaveLength(SUPPORTED_CURRENCIES.length);
    for (const currency of SUPPORTED_CURRENCIES) {
      expect(balances).toContainEqual({ currency, amount: '0' });
    }
  });

  it('grants the signup roles on the same tx with the created id + email', async () => {
    await service.seedAccountDefaults(tx, {
      email: 'new@b.c',
      password: 'hashed-pw',
      name: 'New',
    });
    expect(grantSignupRoles).toHaveBeenCalledWith(tx, 'u-new', 'new@b.c');
  });

  it('canonicalises the raw browser tz before seeding UserSettings', async () => {
    // The Google path hands the tz over uncanonicalised — canonicalisation
    // is this helper's job. (Invalid/absent → omit → schema UTC default is
    // covered through the create() tests above.)
    await service.seedAccountDefaults(tx, {
      email: 'new@b.c',
      password: null,
      name: 'New',
      timezone: 'US/Eastern',
    });
    const settingsArgs = (
      txMocks.userSettings.create.mock.calls as [
        { data: Record<string, unknown> },
      ][]
    )[0][0];
    expect(settingsArgs.data.timezone).toBe('America/New_York');
  });
});
