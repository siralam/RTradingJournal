import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { Prisma, type EmailVerificationCode } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * 10-minute code TTL — matches the design's OTP screen which surfaces "code
 * expires in 10 minutes" copy to the user. Long enough to switch apps and
 * paste from email, short enough that a leaked code is rapidly worthless.
 * Exported because the orchestrator (AuthService.emailStatus) passes the
 * minutes value to the mail template; keeps the two layers in sync.
 */
export const OTP_TTL_MINUTES = 10;
const OTP_TTL_MS = OTP_TTL_MINUTES * 60 * 1000;

/**
 * Anti-spam cooldown between OTP sends to the same email. Surfaced by both
 * `start()` (called from /auth/email-status — refreshes during user dithering)
 * and the future /auth/email-otp/resend endpoint.
 */
const RESEND_COOLDOWN_MS = 30 * 1000;

/**
 * 5 wrong codes → 60s soft lock per the tracker decision. We don't lock the
 * email (that would let an attacker grief any account by hammering codes);
 * we lock the *code row*. After the lock window the user must request a
 * fresh code via resend, which starts attempts at 0.
 */
const MAX_ATTEMPTS = 5;
const LOCK_DURATION_MS = 60 * 1000;

/**
 * Cost 10 — deliberately NOT the shared password `BCRYPT_COST` (12,
 * `src/auth/bcrypt.constants.ts`). A 6-digit code is defended by the
 * 5-attempt row lock + 10-minute TTL above, not by hash cost, and these
 * hashes are minted/compared on unauthenticated endpoints whose per-IP
 * CPU (denial-of-wallet) budgets in auth.controller.ts are calibrated
 * to ~60ms per bcrypt operation. See bcrypt.constants.ts.
 */
const BCRYPT_SALT_ROUNDS = 10;

/**
 * Code generation: 6 decimal digits via Node's CSPRNG `randomInt`. Padded
 * with leading zeros so `000123` is a valid code and not displayed as
 * `123`. NOT using `Math.random()` — that's not cryptographic.
 */
const CODE_DIGITS = 6;
const CODE_RANGE_EXCLUSIVE = 1_000_000;

export type StartResult =
  | { status: 'sent'; code: string; expiresAt: Date }
  | { status: 'cooldown'; retryAfterMs: number }
  | { status: 'locked'; lockedUntil: Date };

export type VerifyResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'NOT_FOUND' | 'EXPIRED' | 'LOCKED' | 'INVALID';
      attemptsLeft?: number;
      lockedUntil?: Date;
    };

/**
 * Email-OTP issuance + verification. Stateless aside from the
 * `EmailVerificationCode` table — every call resolves to one or two
 * indexed Postgres queries plus a bcrypt compare on the verify path.
 *
 * This service does NOT send email — that's the controller / orchestrator's
 * job (Phase 4 wires MailService). `start()` returns the raw code in its
 * success result so the caller can hand it to the mail template. Phase 5's
 * /auth/email-status will call `start()` and `void`-fire the resulting mail
 * send so OTP delivery doesn't add measurable latency to the response (the
 * constant-time anti-enumeration property depends on this).
 */
@Injectable()
export class EmailOtpService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Issue a fresh 6-digit code for `emailLowercase`, superseding any prior
   * active code for that address.
   *
   * Returns:
   *   - `{ status: 'sent', code, expiresAt }` — caller should email `code`.
   *   - `{ status: 'cooldown', retryAfterMs }` — a code was issued within
   *     the last 30 seconds (or a concurrent start() won the race on the
   *     partial unique index); no new code generated, no email expected.
   *     The prior code remains valid until its own `expiresAt`.
   *   - `{ status: 'locked', lockedUntil }` — the latest row was locked
   *     after 5 wrong verify() attempts; resends are refused until the
   *     lock window expires. Caller should surface the timestamp so the
   *     UI can render a countdown.
   *
   * Why supersede on resend (vs re-deliver the same code): if the original
   * email was intercepted, resending should invalidate the leaked code.
   *
   * The caller is expected to lowercase the email upstream; we do NOT
   * normalise here, so any case-sensitivity bug surfaces as a verify miss
   * rather than a silent split between insert and lookup.
   */
  async start(emailLowercase: string): Promise<StartResult> {
    const now = new Date();
    const latest = await this.findLatestRow(emailLowercase);

    // Lock gate. Looks at the latest row regardless of consumedAt because
    // the lock-on-failure path also sets consumedAt — without this check
    // the user could resend immediately and bypass the 60s lock.
    if (latest?.lockedUntil && latest.lockedUntil > now) {
      return { status: 'locked', lockedUntil: latest.lockedUntil };
    }

    // Cooldown gate. Only applies if there's still an unconsumed code
    // (otherwise the prior send was already consumed — either by a
    // successful verify or by the lock branch — and a resend is fine).
    if (
      latest &&
      latest.consumedAt === null &&
      latest.lastSentAt.getTime() + RESEND_COOLDOWN_MS > now.getTime()
    ) {
      const retryAfterMs =
        latest.lastSentAt.getTime() + RESEND_COOLDOWN_MS - now.getTime();
      return { status: 'cooldown', retryAfterMs };
    }

    const code = this.generateCode();
    const codeHash = await bcrypt.hash(code, BCRYPT_SALT_ROUNDS);
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

    // Supersede any prior active code AND insert the new one in one
    // transaction: matches PasswordResetService.requestReset's pattern and
    // closes the same partial-failure window. The partial unique index
    // `EmailVerificationCode_one_active_per_email` (migration
    // 20260526060000) makes the invariant DB-enforced, so two simultaneous
    // start() calls collide on insert — we catch P2002 and surface it as a
    // cooldown, since by the time we got here another request had already
    // successfully issued a code.
    try {
      await this.prisma.$transaction([
        this.prisma.emailVerificationCode.updateMany({
          where: {
            emailLowercase,
            consumedAt: null,
          },
          data: { consumedAt: now },
        }),
        this.prisma.emailVerificationCode.create({
          data: {
            emailLowercase,
            codeHash,
            expiresAt,
            lastSentAt: now,
          },
        }),
      ]);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return { status: 'cooldown', retryAfterMs: RESEND_COOLDOWN_MS };
      }
      throw err;
    }

    return { status: 'sent', code, expiresAt };
  }

  /**
   * Validate a code for `emailLowercase`. Wrong codes increment the
   * attempt counter on the active row; the 5th wrong attempt locks the
   * row for 60s AND marks it consumed (the user must resend to get a
   * fresh code).
   *
   * Reasons:
   *   - `NOT_FOUND` — no active code (never started, or already consumed).
   *   - `EXPIRED` — 10-minute TTL elapsed since issuance.
   *   - `LOCKED` — 5 prior wrong attempts; row is dead until `lockedUntil`.
   *   - `INVALID` — bcrypt compare failed; surface `attemptsLeft` so the
   *     UI can render "n attempts remaining".
   *
   * The success path marks the row consumed atomically; concurrent verify
   * calls with the same correct code see at most one success (the second
   * sees `NOT_FOUND` because `consumedAt` is now set — acceptable, the
   * caller already proved possession).
   */
  async verify(emailLowercase: string, code: string): Promise<VerifyResult> {
    const now = new Date();
    const active = await this.findActiveCode(emailLowercase);

    if (!active) {
      return { ok: false, reason: 'NOT_FOUND' };
    }
    if (active.lockedUntil && active.lockedUntil > now) {
      return { ok: false, reason: 'LOCKED', lockedUntil: active.lockedUntil };
    }
    if (active.expiresAt <= now) {
      return { ok: false, reason: 'EXPIRED' };
    }

    const match = await bcrypt.compare(code, active.codeHash);
    if (match) {
      await this.prisma.emailVerificationCode.update({
        where: { id: active.id },
        data: { consumedAt: now },
      });
      return { ok: true };
    }

    const newAttempts = active.attempts + 1;
    if (newAttempts >= MAX_ATTEMPTS) {
      const lockedUntil = new Date(now.getTime() + LOCK_DURATION_MS);
      await this.prisma.emailVerificationCode.update({
        where: { id: active.id },
        data: {
          attempts: newAttempts,
          lockedUntil,
          // Kill the code — the user must resend after the lock window.
          consumedAt: now,
        },
      });
      return { ok: false, reason: 'LOCKED', lockedUntil };
    }

    await this.prisma.emailVerificationCode.update({
      where: { id: active.id },
      data: { attempts: newAttempts },
    });
    return {
      ok: false,
      reason: 'INVALID',
      attemptsLeft: MAX_ATTEMPTS - newAttempts,
    };
  }

  /**
   * Latest unconsumed code row for an email — used by verify(). We
   * deliberately do NOT filter on `expiresAt > now` or `lockedUntil <= now`
   * here; those states are surfaced as specific verify reasons (EXPIRED /
   * LOCKED) so the caller can react differently than for NOT_FOUND.
   */
  private async findActiveCode(
    emailLowercase: string,
  ): Promise<EmailVerificationCode | null> {
    return this.prisma.emailVerificationCode.findFirst({
      where: {
        emailLowercase,
        consumedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Latest row for an email, regardless of `consumedAt` — used by start()
   * to gate on `lockedUntil`. Lock-after-5-fails sets BOTH consumedAt and
   * lockedUntil; findActiveCode wouldn't see it, so resends would slip
   * through. This lookup catches that.
   */
  private async findLatestRow(
    emailLowercase: string,
  ): Promise<EmailVerificationCode | null> {
    return this.prisma.emailVerificationCode.findFirst({
      where: { emailLowercase },
      orderBy: { createdAt: 'desc' },
    });
  }

  private generateCode(): string {
    const n = randomInt(0, CODE_RANGE_EXCLUSIVE);
    return n.toString().padStart(CODE_DIGITS, '0');
  }
}
