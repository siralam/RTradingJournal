import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GoogleAuthService, GOOGLE_PROVIDER } from './google-auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';

// UsersService.seedAccountDefaults runs inside the new-user $transaction; stub
// it so the DI graph resolves and the seeding internals (covered by
// users.service.spec.ts) are a no-op here. These tests assert the delegation
// params + the tx-composed UserIdentity link instead.
const mockSeedAccountDefaults = jest.fn();
const usersProvider = () => ({
  provide: UsersService,
  useValue: { seedAccountDefaults: mockSeedAccountDefaults },
});

// google-auth-library is mocked module-wide so we can drive verifyIdToken
// from each test without making a network call.
const mockVerifyIdToken = jest.fn();
jest.mock('google-auth-library', () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({
    verifyIdToken: mockVerifyIdToken,
  })),
}));

type FakePayload = {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  iss?: string;
  locale?: string;
};

// Default a valid Google issuer so each test does not have to repeat it; tests
// that want to assert the iss check pass `iss` explicitly.
const mockTicket = (payload: FakePayload) => ({
  getPayload: () => ({ iss: 'https://accounts.google.com', ...payload }),
});

describe('GoogleAuthService', () => {
  let service: GoogleAuthService;
  const prisma = {
    userIdentity: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    // clearAllMocks does NOT drain a mockResolvedValueOnce queue — reset
    // explicitly so an unconsumed seed result can never leak across tests.
    mockSeedAccountDefaults.mockReset();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GoogleAuthService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) =>
              k === 'GOOGLE_CLIENT_ID' ? 'test-client-id' : undefined,
          },
        },
        usersProvider(),
      ],
    }).compile();
    service = module.get(GoogleAuthService);
  });

  describe('signInOrSignUp', () => {
    it('returns existing user when (provider, sub) is already linked', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'google-sub-1',
          email: 'a@b.c',
          email_verified: true,
          name: 'Alice',
        }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce({
        userId: 'u1',
        user: { id: 'u1', email: 'a@b.c' },
      });

      const user = await service.signInOrSignUp('tok');
      expect(user.id).toBe('u1');
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('auto-links to existing user when email matches AND email_verified=true', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'google-sub-2',
          email: 'a@b.c',
          email_verified: true,
        }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce(null);
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u2',
        email: 'a@b.c',
      });

      const user = await service.signInOrSignUp('tok');
      expect(user.id).toBe('u2');
      expect(prisma.userIdentity.create).toHaveBeenCalledWith({
        data: {
          userId: 'u2',
          provider: GOOGLE_PROVIDER,
          providerUserId: 'google-sub-2',
          email: 'a@b.c',
        },
      });
    });

    it('refuses to auto-link when email_verified is false', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'google-sub-3',
          email: 'a@b.c',
          email_verified: false,
        }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce(null);
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u3',
        email: 'a@b.c',
      });

      await expect(service.signInOrSignUp('tok')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.userIdentity.create).not.toHaveBeenCalled();
    });

    it('creates a new user via the shared seeding helper, linking the identity in the same tx', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'google-sub-4',
          email: 'new@b.c',
          email_verified: true,
          name: 'New',
        }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce(null);
      prisma.user.findUnique.mockResolvedValueOnce(null);
      type TxClient = { userIdentity: { create: jest.Mock } };
      const tx: TxClient = {
        userIdentity: { create: jest.fn().mockResolvedValueOnce({}) },
      };
      prisma.$transaction.mockImplementationOnce(
        (fn: (t: TxClient) => Promise<unknown>) => fn(tx),
      );
      mockSeedAccountDefaults.mockResolvedValueOnce({
        id: 'u4',
        email: 'new@b.c',
      });

      const user = await service.signInOrSignUp('tok');
      expect(user.id).toBe('u4');
      // The helper receives the federated shape: null password (the account
      // has no local credential until the user sets one) + the Google name.
      expect(mockSeedAccountDefaults).toHaveBeenCalledWith(tx, {
        email: 'new@b.c',
        password: null,
        name: 'New',
        timezone: undefined,
      });
      // The identity link is composed into the SAME transaction, so a failed
      // link rolls the whole account creation back.
      expect(tx.userIdentity.create).toHaveBeenCalledWith({
        data: {
          userId: 'u4',
          provider: GOOGLE_PROVIDER,
          providerUserId: 'google-sub-4',
          email: 'new@b.c',
        },
      });
    });

    it('does NOT seed a preferred language from Google’s locale claim on signup', async () => {
      // Deliberate decoupling: the user's Google-account language is their
      // choice for Google, not for this app. Even when Google sends a locale
      // that matches a supported value ("zh-TW"), nothing locale-derived may
      // reach the seeding helper — the UserSettings column default (NULL)
      // stays the source of truth and the user picks explicitly later.
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'google-sub-locale',
          email: 'zh@b.c',
          email_verified: true,
          name: 'Z',
          locale: 'zh-TW',
        }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce(null);
      prisma.user.findUnique.mockResolvedValueOnce(null);
      type TxClient = { userIdentity: { create: jest.Mock } };
      const tx: TxClient = {
        userIdentity: { create: jest.fn().mockResolvedValueOnce({}) },
      };
      prisma.$transaction.mockImplementationOnce(
        (fn: (t: TxClient) => Promise<unknown>) => fn(tx),
      );
      mockSeedAccountDefaults.mockResolvedValueOnce({
        id: 'u-zh',
        email: 'zh@b.c',
      });

      await service.signInOrSignUp('tok');

      // Exact-match on the params object: the locale claim must not ride
      // along under any key.
      expect(mockSeedAccountDefaults).toHaveBeenCalledWith(tx, {
        email: 'zh@b.c',
        password: null,
        name: 'Z',
        timezone: undefined,
      });
    });

    // ── browser-tz-at-signup (the one sanctioned browser-tz use) ──
    it('passes the RAW browser tz through to the seeding helper on new-account create', async () => {
      // Canonicalisation (US/Eastern → America/New_York) and the
      // invalid-tz-→-omit rule live INSIDE seedAccountDefaults and are
      // asserted in users.service.spec.ts; this path's job is only to hand
      // the raw value over, untouched, on the create branch.
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({ sub: 'g-tz', email: 'new@b.c', email_verified: true }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce(null);
      prisma.user.findUnique.mockResolvedValueOnce(null);
      type TxClient = { userIdentity: { create: jest.Mock } };
      const tx: TxClient = {
        userIdentity: { create: jest.fn().mockResolvedValueOnce({}) },
      };
      prisma.$transaction.mockImplementationOnce(
        (fn: (t: TxClient) => Promise<unknown>) => fn(tx),
      );
      mockSeedAccountDefaults.mockResolvedValueOnce({
        id: 'u-new',
        email: 'new@b.c',
      });

      await service.signInOrSignUp('tok', 'US/Eastern');

      expect(mockSeedAccountDefaults).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ timezone: 'US/Eastern' }),
      );
    });

    it('never overwrites the journal tz of a returning (already-linked) user', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({ sub: 'g-ex', email: 'ex@b.c', email_verified: true }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce({
        userId: 'u-ex',
        user: { id: 'u-ex', email: 'ex@b.c' },
      });

      const user = await service.signInOrSignUp('tok', 'Asia/Hong_Kong');

      expect(user.id).toBe('u-ex');
      // Existing-identity path returns before opening the create transaction —
      // the seeding helper (which owns tz seeding) is never reached.
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(mockSeedAccountDefaults).not.toHaveBeenCalled();
    });

    it('throws 503 when GOOGLE_CLIENT_ID is unset', async () => {
      const module = await Test.createTestingModule({
        providers: [
          GoogleAuthService,
          { provide: PrismaService, useValue: prisma },
          {
            provide: ConfigService,
            useValue: { get: () => undefined },
          },
          usersProvider(),
        ],
      }).compile();
      const unconfigured = module.get(GoogleAuthService);
      await expect(unconfigured.signInOrSignUp('tok')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('rejects invalid tokens', async () => {
      mockVerifyIdToken.mockRejectedValueOnce(new Error('bad signature'));
      await expect(service.signInOrSignUp('tok')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects tokens whose iss is not a Google issuer', async () => {
      // Defense in depth — even if the signature and aud somehow matched a
      // non-Google issuer, the explicit iss check must reject the token.
      mockVerifyIdToken.mockResolvedValueOnce({
        getPayload: () => ({
          sub: 'g-bad',
          email: 'a@b.c',
          email_verified: true,
          iss: 'https://evil.example.com',
        }),
      });
      await expect(service.signInOrSignUp('tok')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects tokens that carry no email claim', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({ sub: 'g-no-email', email_verified: true }),
      );
      await expect(service.signInOrSignUp('tok')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('refuses to auto-link when the user already has a different Google account linked', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'google-sub-other',
          email: 'abc@b.c',
          email_verified: true,
        }),
      );
      prisma.userIdentity.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          userId: 'u-linked',
          provider: GOOGLE_PROVIDER,
          providerUserId: 'google-sub-linked',
          email: 'def@b.c',
        });
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u-linked',
        email: 'abc@b.c',
      });

      await expect(service.signInOrSignUp('tok')).rejects.toMatchObject({
        response: {
          code: 'GOOGLE_ALREADY_LINKED_DIFFERENT',
          accountEmail: 'abc@b.c',
          linkedGoogleEmail: 'def@b.c',
        },
      });
      expect(prisma.userIdentity.create).not.toHaveBeenCalled();
    });

    it('refuses to create a new account when email_verified is false', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'g-unv',
          email: 'fresh@b.c',
          email_verified: false,
        }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce(null);
      prisma.user.findUnique.mockResolvedValueOnce(null);
      await expect(service.signInOrSignUp('tok')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('linkToUser', () => {
    it('refuses to link a Google identity whose email is not verified', async () => {
      // Defense in depth: attacker who controls a Google account whose
      // email claim is unverified (e.g. a Workspace secondary email) must
      // not be able to bind it to a victim's account via a stolen session.
      // Once linked, signInOrSignUp's existing-identity path bypasses
      // email_verified, so the gate has to fire at link time.
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'attacker-sub',
          email: 'victim@b.c',
          email_verified: false,
        }),
      );

      await expect(
        service.linkToUser('u-victim', 'tok'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.userIdentity.findUnique).not.toHaveBeenCalled();
      expect(prisma.userIdentity.create).not.toHaveBeenCalled();
    });

    it('is idempotent when already linked to the same user', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({ sub: 'g-5', email: 'a@b.c', email_verified: true }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce({ userId: 'u5' });

      await expect(service.linkToUser('u5', 'tok')).resolves.toBeUndefined();
      expect(prisma.userIdentity.create).not.toHaveBeenCalled();
    });

    it('conflicts when Google account is linked to a different user', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({ sub: 'g-6', email: 'a@b.c', email_verified: true }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce({
        userId: 'someone-else',
      });

      await expect(service.linkToUser('u6', 'tok')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('conflicts when DB unique-violation fires on create (race-safe path)', async () => {
      // The "this user already has Google linked" invariant is enforced by
      // the @@unique([userId, provider]) index, so the service relies on
      // catching P2002 from create() rather than a pre-read findFirst.
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({ sub: 'g-7', email: 'a@b.c', email_verified: true }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce(null);
      const p2002 = new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      });
      prisma.userIdentity.create.mockRejectedValueOnce(p2002);

      await expect(service.linkToUser('u7', 'tok')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('returns 503 when GOOGLE_CLIENT_ID is unset', async () => {
      const module = await Test.createTestingModule({
        providers: [
          GoogleAuthService,
          { provide: PrismaService, useValue: prisma },
          { provide: ConfigService, useValue: { get: () => undefined } },
          usersProvider(),
        ],
      }).compile();
      await expect(
        module.get(GoogleAuthService).linkToUser('u', 'tok'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('verifyAndMatchLinkedUser (sensitive-action step-up)', () => {
    it('resolves when the token sub matches the user’s linked Google identity', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'google-sub-1',
          email: 'a@b.c',
          email_verified: true,
        }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce({
        userId: 'u1',
        provider: GOOGLE_PROVIDER,
        providerUserId: 'google-sub-1',
      });

      await expect(
        service.verifyAndMatchLinkedUser('u1', 'tok'),
      ).resolves.toBeUndefined();
    });

    it('rejects when the token sub does NOT match the linked identity', async () => {
      // An attacker holding the victim's JWT + an ID token from their OWN
      // Google account must not be able to step up — the sub on the token
      // doesn't match the victim's linked providerUserId.
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({
          sub: 'attacker-sub',
          email: 'attacker@b.c',
          email_verified: true,
        }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce({
        userId: 'u1',
        provider: GOOGLE_PROVIDER,
        providerUserId: 'victim-sub',
      });

      await expect(
        service.verifyAndMatchLinkedUser('u1', 'tok'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects when the user has no Google identity linked at all', async () => {
      mockVerifyIdToken.mockResolvedValueOnce(
        mockTicket({ sub: 'g-x', email: 'a@b.c', email_verified: true }),
      );
      prisma.userIdentity.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.verifyAndMatchLinkedUser('u-no-google', 'tok'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('propagates bad-token errors from the verifier', async () => {
      mockVerifyIdToken.mockRejectedValueOnce(new Error('bad signature'));
      await expect(
        service.verifyAndMatchLinkedUser('u1', 'tok'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('unlinkFromUser', () => {
    it('refuses to unlink when it would lock the user out', async () => {
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u8',
        password: null,
        identities: [{ provider: GOOGLE_PROVIDER }],
      });

      await expect(service.unlinkFromUser('u8')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.userIdentity.deleteMany).not.toHaveBeenCalled();
    });

    it('unlinks when the user still has a password', async () => {
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u9',
        password: 'hash',
        identities: [{ provider: GOOGLE_PROVIDER }],
      });
      prisma.userIdentity.deleteMany.mockResolvedValueOnce({ count: 1 });

      await expect(service.unlinkFromUser('u9')).resolves.toBeUndefined();
      expect(prisma.userIdentity.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'u9', provider: GOOGLE_PROVIDER },
      });
    });

    it('400 when no Google identity exists for the user', async () => {
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u10',
        password: 'hash',
        identities: [],
      });

      await expect(service.unlinkFromUser('u10')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('unlinks a no-password user when a non-Google identity remains', async () => {
      // The lock-out guard checks for "no password AND no other identity".
      // A user with a non-Google identity still has a way back in.
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u11',
        password: null,
        identities: [{ provider: GOOGLE_PROVIDER }, { provider: 'apple' }],
      });
      prisma.userIdentity.deleteMany.mockResolvedValueOnce({ count: 1 });

      await expect(service.unlinkFromUser('u11')).resolves.toBeUndefined();
    });
  });
});
