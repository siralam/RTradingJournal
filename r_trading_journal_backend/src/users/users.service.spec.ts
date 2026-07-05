import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { RolesService } from '../admin/roles.service';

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
