import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RolesService } from '../admin/roles.service';
import {
  DEFAULT_PORTFOLIO_CURRENCY,
  DEFAULT_PORTFOLIO_NAME,
  DEFAULT_R_PERCENTAGE,
  SUPPORTED_CURRENCIES,
} from '../portfolio/constants';
import { normalizeIanaTimezone } from '../common/utils/timezone';

export const GOOGLE_PROVIDER = 'google';

// Issuer claim values Google may set on ID tokens. The library's
// verifyIdToken checks signature/aud/exp but does not enforce iss; we assert
// it here explicitly per https://developers.google.com/identity/sign-in/web/backend-auth.
const ACCEPTED_GOOGLE_ISSUERS = new Set([
  'https://accounts.google.com',
  'accounts.google.com',
]);

@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger(GoogleAuthService.name);
  private readonly client: OAuth2Client | null;
  private readonly clientId: string;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly roles: RolesService,
  ) {
    // Treat unset OR empty-string the same — both mean "not configured".
    const id = this.config.get<string>('GOOGLE_CLIENT_ID') ?? '';
    this.clientId = id;
    this.client = id ? new OAuth2Client(id) : null;
  }

  /**
   * Verify a Google Identity Services ID token (the JWT the GIS popup returns
   * to the frontend). Throws on bad signature, expiry, audience mismatch, or
   * a non-Google issuer.
   */
  private async verifyIdToken(idToken: string): Promise<TokenPayload> {
    if (!this.client || !this.clientId) {
      throw new ServiceUnavailableException(
        'Google sign-in is not configured on this server',
      );
    }
    let ticket;
    try {
      ticket = await this.client.verifyIdToken({
        idToken,
        audience: this.clientId,
      });
    } catch (err) {
      // Log a sanitised diagnostic only — google-auth-library error strings
      // can echo back fragments of the submitted token, the claimed email,
      // or the aud/iss values from a malformed payload. Those should not
      // land in long-lived log aggregators. The class name preserves the
      // signal needed to triage a real misconfiguration (e.g.
      // "TokenExpiredError" vs "JsonWebTokenError").
      const name = err instanceof Error ? err.constructor.name : 'unknown';
      this.logger.warn(`Google ID token verification failed: ${name}`);
      throw new UnauthorizedException('Invalid Google ID token');
    }
    const payload = ticket.getPayload();
    if (!payload || !payload.sub) {
      throw new UnauthorizedException('Invalid Google ID token');
    }
    if (!payload.iss || !ACCEPTED_GOOGLE_ISSUERS.has(payload.iss)) {
      // Defense in depth: reject anything not minted by Google directly even
      // if the signature and audience happened to match.
      throw new UnauthorizedException('Invalid Google ID token issuer');
    }
    return payload;
  }

  /**
   * Sign-in / sign-up flow used by POST /auth/google.
   *
   * Resolution order:
   *   1. If a UserIdentity row exists for (google, sub) — return its user.
   *   2. Else if a User exists with this email AND Google reports the email
   *      as verified — auto-link by inserting a UserIdentity row.
   *   3. Else if a User exists with this email but the email is NOT verified
   *      by Google — refuse to auto-link (security: an unverified Google
   *      email must not take over an existing local account).
   *   4. Else — create a new User (no password) plus default UserSettings,
   *      Portfolio, and Balance rows, mirroring UsersService.create.
   *
   * Race safety: steps 2 and 4 each wrap their writes in a `$transaction`,
   * and the whole pipeline is retried once on `P2002` (unique-constraint
   * violation) — that's what happens when a second concurrent request for
   * the same Google account wins the create. The retry replays the lookup
   * branch and returns the now-existing row.
   */
  async signInOrSignUp(idToken: string, timezone?: string): Promise<User> {
    const payload = await this.verifyIdToken(idToken);
    // Google always lowercases the email in the ID token, but normalise
    // anyway so a future provider quirk can't slip past the User.email lookup.
    const email = payload.email?.toLowerCase();
    if (!email) {
      throw new UnauthorizedException(
        'Google account did not provide an email address',
      );
    }

    try {
      return await this.resolveSignIn(payload, email, timezone);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        // Lost a race against a concurrent sign-up for the same email or
        // identity. Replay from the top — the second attempt will find the
        // now-existing row in step 1 or 2 instead of trying to create.
        this.logger.log(
          'Google sign-in lost concurrent insert race — retrying',
        );
        return await this.resolveSignIn(payload, email, timezone);
      }
      throw err;
    }
  }

  /**
   * `timezone` (browser tz captured at sign-up) is applied ONLY on the
   * new-account branch (step 4); returning users / auto-links never have their
   * stored journal tz overwritten (ADR-31).
   */
  private async resolveSignIn(
    payload: TokenPayload,
    email: string,
    timezone?: string,
  ): Promise<User> {
    const providerUserId = payload.sub;
    const emailVerified = payload.email_verified === true;
    const name = payload.name ?? payload.given_name ?? email;
    // `payload.locale` is deliberately ignored. The Google account's
    // language is the user's choice for Google, not for this app — coupling
    // them surprised the principle of least astonishment (a Chinese-Google
    // user setting up an English trading journal would receive Chinese
    // emails until they hunted down the toggle in Settings). New users get
    // `preferredLanguage = null` (app default) and pick explicitly when
    // they need to.

    // 1. Existing identity link → straight login
    const existingIdentity = await this.prisma.userIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: GOOGLE_PROVIDER,
          providerUserId,
        },
      },
      include: { user: true },
    });
    if (existingIdentity) {
      return existingIdentity.user;
    }

    // 2 & 3. User with this email exists → auto-link only if email is verified
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existingUser) {
      if (!emailVerified) {
        throw new UnauthorizedException(
          'An account with this email already exists. Sign in with your password first, then link Google from settings.',
        );
      }
      await this.assertNoExistingGoogleLink(
        existingUser.id,
        existingUser.email,
      );
      try {
        await this.prisma.userIdentity.create({
          data: {
            userId: existingUser.id,
            provider: GOOGLE_PROVIDER,
            providerUserId,
            email,
          },
        });
      } catch (err) {
        // Lost a race against a concurrent link — surface the same hint as
        // the pre-check instead of an opaque P2002 / 500.
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          await this.assertNoExistingGoogleLink(
            existingUser.id,
            existingUser.email,
          );
        }
        throw err;
      }
      this.logger.log(
        `Auto-linked Google identity to existing user userId=${existingUser.id}`,
      );
      return existingUser;
    }

    // 4. New user — create the same default rows as the email/password signup
    // path so the rest of the app sees a fully-formed account.
    if (!emailVerified) {
      // Defensive: Google should not issue an ID token without a verified
      // email in practice, but if it does, do not silently create an account.
      throw new UnauthorizedException(
        'Google account email is not verified — cannot create an account',
      );
    }

    // Seed the journal tz from the browser tz captured at sign-up (only on
    // create — never overwrite a returning user). Invalid/absent → null → the
    // schema's UTC default.
    const normalizedTimezone = normalizeIanaTimezone(timezone);

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          password: null,
          name,
        },
      });

      await tx.userSettings.create({
        data: {
          userId: user.id,
          ...(normalizedTimezone ? { timezone: normalizedTimezone } : {}),
        },
      });

      await tx.portfolio.create({
        data: {
          userId: user.id,
          name: DEFAULT_PORTFOLIO_NAME,
          currency: DEFAULT_PORTFOLIO_CURRENCY,
          rPercentage: DEFAULT_R_PERCENTAGE,
          balances: {
            create: SUPPORTED_CURRENCIES.map((currency) => ({
              currency,
              amount: '0',
            })),
          },
        },
      });

      await tx.userIdentity.create({
        data: {
          userId: user.id,
          provider: GOOGLE_PROVIDER,
          providerUserId,
          email,
        },
      });

      // Promote the owner (ADMIN_EMAILS) to admin on Google sign-up — covers
      // owner accounts first created after the boot sweep (ADR-44).
      await this.roles.grantAdminIfOwnerEmail(tx, user.id, email);

      return user;
    });

    this.logger.log(`Created new user via Google sign-up userId=${created.id}`);
    return created;
  }

  /**
   * Refuse a second Google identity on the same user. Typical case: the user
   * registered with abc@gmail.com, linked def@gmail.com in Settings, then
   * tries "Sign in with Google" using abc@gmail.com — they likely own both
   * accounts and just picked the wrong one.
   */
  private async assertNoExistingGoogleLink(
    userId: string,
    accountEmail: string,
  ): Promise<void> {
    const linked = await this.prisma.userIdentity.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: GOOGLE_PROVIDER,
        },
      },
    });
    if (!linked) {
      return;
    }
    const linkedEmail = linked.email;
    throw new ConflictException({
      statusCode: 409,
      message: linkedEmail
        ? `${accountEmail} is already linked to another Google account (${linkedEmail}). Sign in with that Google account, use your email and password, or change the link in Settings → Connections.`
        : `${accountEmail} is already linked to another Google account. Sign in with that Google account, use your email and password, or change the link in Settings → Connections.`,
      code: 'GOOGLE_ALREADY_LINKED_DIFFERENT',
      accountEmail,
      linkedGoogleEmail: linkedEmail ?? undefined,
      error: 'Conflict',
    });
  }

  /**
   * Sensitive-action step-up: verify a fresh Google ID token and confirm
   * its `sub` matches the user's already-linked Google identity.
   *
   * Use case: a federated-only user (no local password) setting their first
   * password. The JWT alone is too weak a credential for that action — if
   * stolen, the attacker can convert it into a permanent email+password
   * credential. Requiring a fresh ID token re-establishes the same trust
   * level as the original Google sign-in.
   *
   * Throws on: bad token (UnauthorizedException), no Google identity linked
   * (BadRequestException — the caller has nothing to step up against), or
   * sub mismatch (UnauthorizedException — the token belongs to a different
   * Google account).
   */
  async verifyAndMatchLinkedUser(
    userId: string,
    idToken: string,
  ): Promise<void> {
    const payload = await this.verifyIdToken(idToken);
    const identity = await this.prisma.userIdentity.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: GOOGLE_PROVIDER,
        },
      },
    });
    if (!identity) {
      throw new BadRequestException('No Google account is linked to this user');
    }
    if (identity.providerUserId !== payload.sub) {
      throw new UnauthorizedException(
        'Google account does not match the linked identity',
      );
    }
  }

  /**
   * Link a Google account to an already-authenticated user.
   *
   *   - Refuses if the Google account is already linked to a different user
   *     (the @@unique([provider, providerUserId]) index would also reject;
   *     we throw a clearer 409 first).
   *   - Refuses if this user already has a Google identity linked. The
   *     @@unique([userId, provider]) index enforces the same invariant at
   *     the DB layer in case two concurrent requests race past the read.
   *   - No-op-success if the same Google account is already linked to this
   *     same user (idempotent).
   */
  async linkToUser(userId: string, idToken: string): Promise<void> {
    const payload = await this.verifyIdToken(idToken);
    const providerUserId = payload.sub;
    const email = payload.email?.toLowerCase() ?? null;

    // Mirror signInOrSignUp's auto-link guard: refuse to bind a Google
    // identity whose email Google itself has not verified. Without this,
    // an attacker who controls a Google account with an unverified email
    // claim could trick a victim (via a stolen/leaked session) into
    // linking the attacker's Google identity to the victim's account —
    // and from then on, the attacker would sign in via Google indefinitely
    // because the existing-identity path of signInOrSignUp does not
    // re-check email_verified on re-login.
    if (payload.email_verified !== true) {
      throw new UnauthorizedException(
        'Google account email is not verified — cannot link',
      );
    }

    const existing = await this.prisma.userIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: GOOGLE_PROVIDER,
          providerUserId,
        },
      },
    });
    if (existing) {
      if (existing.userId === userId) {
        return;
      }
      // Structured payload so the SPA can localize. The English `message`
      // is the fallback for clients that don't recognize the code.
      throw new ConflictException({
        code: 'GOOGLE_ALREADY_LINKED_OTHER_USER',
        message: 'This Google account is already linked to a different user',
      });
    }

    try {
      await this.prisma.userIdentity.create({
        data: {
          userId,
          provider: GOOGLE_PROVIDER,
          providerUserId,
          email,
        },
      });
    } catch (err) {
      // The user already has a Google identity (raced or pre-existing). Both
      // unique indexes can fire here — surface a clear 409 either way.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'GOOGLE_ALREADY_LINKED_THIS_USER',
          message:
            'A Google account is already linked to this user. Unlink it first.',
        });
      }
      throw err;
    }
    this.logger.log(`Linked Google identity to userId=${userId}`);
  }

  /**
   * Unlink the Google identity from a user. Refuses if it would leave the
   * user with no way to sign in (no password AND no other identity).
   */
  async unlinkFromUser(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { identities: true },
    });
    if (!user) {
      throw new UnauthorizedException();
    }

    const googleIdentities = user.identities.filter(
      (i) => i.provider === GOOGLE_PROVIDER,
    );
    if (googleIdentities.length === 0) {
      throw new BadRequestException('No Google account is linked to this user');
    }

    const otherIdentities = user.identities.filter(
      (i) => i.provider !== GOOGLE_PROVIDER,
    );
    if (!user.password && otherIdentities.length === 0) {
      throw new BadRequestException(
        'Cannot unlink Google: set a password first or you will be locked out of your account',
      );
    }

    await this.prisma.userIdentity.deleteMany({
      where: { userId, provider: GOOGLE_PROVIDER },
    });
    this.logger.log(`Unlinked Google identity from userId=${userId}`);
  }
}
