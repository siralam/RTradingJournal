import {
  Controller,
  Post,
  Delete,
  Body,
  UnauthorizedException,
  Get,
  HttpCode,
  HttpStatus,
  UseGuards,
  Request,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard, seconds } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { GoogleAuthService } from './google-auth.service';
import { PasswordResetService } from './password-reset.service';
import { LoginDto } from './dto/login.dto';
import { EmailStatusDto, EmailStatusResponseDto } from './dto/email-status.dto';
import {
  EmailOtpVerifyDto,
  EmailOtpVerifyResponseDto,
} from './dto/email-otp-verify.dto';
import { EmailOtpResendDto } from './dto/email-otp-resend.dto';
import { SignupDto } from './dto/signup.dto';
import { AuthResponseDto } from './dto/auth-response.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SignOutOtherSessionsDto } from './dto/sign-out-other-sessions.dto';
import { ProfileResponseDto } from './dto/profile-response.dto';
import { ExtractJwt } from 'passport-jwt';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import {
  TRUSTED_DEVICE_COOKIE,
  trustedDeviceCookieOptions,
} from './trusted-device/trusted-device.service';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import type { FastifyReply, FastifyRequest } from 'fastify';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private googleAuthService: GoogleAuthService,
    private passwordResetService: PasswordResetService,
    private config: ConfigService,
  ) {}

  @Post('login')
  // 10 attempts/min and 30/15min per IP — survives a forgotten-password
  // session, blocks credential-stuffing bursts.
  @UseGuards(ThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 10 },
    sustained: { ttl: seconds(15 * 60), limit: 30 },
  })
  @ApiOperation({
    summary: 'User login',
    description: 'Authenticate user and return JWT token',
  })
  @ApiResponse({
    status: 200,
    description: 'Successfully authenticated',
    type: AuthResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Invalid credentials, account locked, federated-only account, or ' +
      'new-device OTP required. The body carries a stable `code` field ' +
      'so the client can branch:\n' +
      '  - `USE_GOOGLE_LOGIN` — account has no local password, sign in via Google.\n' +
      '  - `ACCOUNT_LOCKED` — too many failed attempts; `lockedUntil` ISO 8601 is the countdown target.\n' +
      '  - `NEW_DEVICE_OTP_REQUIRED` — credentials correct but the device is not trusted; route back to OTP.\n' +
      '  - (no code) — generic invalid credentials; `attemptsLeft` may be present.',
  })
  async login(
    @Body() loginDto: LoginDto,
    @Request() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponseDto> {
    const result = await this.authService.validateUser(
      loginDto.email,
      loginDto.password,
    );

    if (result.kind === 'use_google') {
      // The 'message' becomes the human-readable error; 'code' is the stable
      // machine-readable identifier the web client branches on.
      throw new UnauthorizedException({
        statusCode: 401,
        message:
          'This account uses Google sign-in. Click "Sign in with Google".',
        code: 'USE_GOOGLE_LOGIN',
        error: 'Unauthorized',
      });
    }

    if (result.kind === 'locked') {
      throw new UnauthorizedException({
        statusCode: 401,
        message:
          'Too many failed login attempts. Try again after the lockout window expires.',
        code: 'ACCOUNT_LOCKED',
        lockedUntil: result.lockedUntil.toISOString(),
      });
    }

    if (result.kind === 'invalid') {
      throw new UnauthorizedException({
        statusCode: 401,
        message: 'Invalid credentials',
        attemptsLeft: result.attemptsLeft,
      });
    }

    // result.kind === 'ok' — proceed to device-trust gate.
    const { auth, trustedDeviceCookie } = await this.authService.signIn({
      user: result.user,
      loginToken: loginDto.loginToken,
      cookie: req.cookies[TRUSTED_DEVICE_COOKIE],
      userAgent: this.extractCappedUserAgent(req),
    });
    this.writeTrustedDeviceCookie(reply, trustedDeviceCookie);
    return auth;
  }

  @Post('google')
  // Mirror /login throttle: same surface area for abuse (credential testing,
  // automated signup spam) and a Google ID-token verification round-trip is
  // still cheap enough that 10/min is permissive for humans.
  @UseGuards(ThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 10 },
    sustained: { ttl: seconds(15 * 60), limit: 30 },
  })
  @ApiOperation({
    summary: 'Sign in or sign up with a Google ID token',
    description:
      'Verifies the Google Identity Services ID token, then logs the user in. ' +
      'Creates a new account if no matching user exists. Auto-links to an existing ' +
      'account when the matched email is marked verified by Google.',
  })
  @ApiResponse({
    status: 200,
    description: 'Successfully authenticated',
    type: AuthResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Invalid Google ID token' })
  @ApiResponse({
    status: 409,
    description:
      'Conflict — e.g. the matched account already has a different Google identity linked ' +
      '(`code: "GOOGLE_ALREADY_LINKED_DIFFERENT"`)',
  })
  @ApiResponse({
    status: 503,
    description: 'Google sign-in is not configured on this server',
  })
  async googleLogin(
    @Body() dto: GoogleLoginDto,
    @Request() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponseDto> {
    const user = await this.googleAuthService.signInOrSignUp(
      dto.idToken,
      dto.timezone,
    );
    const { auth, trustedDeviceCookie } = await this.authService.loginViaGoogle(
      {
        user,
        cookie: req.cookies[TRUSTED_DEVICE_COOKIE],
        userAgent: this.extractCappedUserAgent(req),
      },
    );
    this.writeTrustedDeviceCookie(reply, trustedDeviceCookie);
    return auth;
  }

  @Post('email-status')
  // Onboarding card's entry point — high call volume on signup pages,
  // also the first surface a bot would hammer. Tight per-IP throttle in
  // addition to the Turnstile CAPTCHA: 30/min copes with humans (refresh,
  // re-submit) and a 120/15min sustained limit caps the slow drip an
  // attacker would use after a clean burst. Revisit after Phase 11 has
  // real-traffic numbers.
  @UseGuards(ThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 30 },
    sustained: { ttl: seconds(15 * 60), limit: 120 },
  })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Onboarding-flow routing decision',
    description:
      'Routes the typed email to one of two onboarding screens: ' +
      '`password` when the browser presents a valid trusted-device cookie ' +
      'for a user with a local password, or `otp` for every other case ' +
      '(new device, unknown email, bot, Google-only account). When the email ' +
      'belongs to a real user with no trusted cookie, a 6-digit OTP is ' +
      'dispatched fire-and-forget so the response wall-clock is identical ' +
      'whether the email exists or not.',
  })
  @ApiResponse({
    status: 200,
    description: 'Routing decision returned',
    type: EmailStatusResponseDto,
  })
  async emailStatus(
    @Body() dto: EmailStatusDto,
    @Request() req: FastifyRequest,
  ): Promise<EmailStatusResponseDto> {
    // `req.cookies` is populated by @fastify/cookie (registered in
    // main.ts). The cookie is HTTP-only, so the client cannot send it
    // any other way — falling back to undefined when absent.
    const cookie = req.cookies[TRUSTED_DEVICE_COOKIE];
    return this.authService.emailStatus({
      email: dto.email,
      captchaToken: dto.captchaToken,
      cookie,
      // req.ip is the real client IP in both trust modes: with TRUST_PROXY
      // off (the default) it is the socket peer; behind a sanitizing proxy
      // with TRUST_PROXY set it is the forwarded client address (ADR-58).
      // Pass it (not raw X-Forwarded-For) to Turnstile — see the design
      // doc's note about Turnstile silently rejecting comma-list IPs.
      remoteIp: req.ip,
    });
  }

  @Post('email-otp/verify')
  // Same throttle envelope as /email-status — both endpoints are part of
  // the unauthenticated onboarding card flow. Each call does one bcrypt
  // compare (~60ms at cost 10) so the per-IP limit caps CPU at ~2 s/min.
  // EmailOtpService applies its OWN 5-attempt-per-row lock as the inner
  // gate, so this throttle is denial-of-wallet protection, not the
  // brute-force defence.
  @UseGuards(ThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 30 },
    sustained: { ttl: seconds(15 * 60), limit: 120 },
  })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify a 6-digit email-OTP code',
    description:
      'Validates the code the user typed against the active ' +
      'EmailVerificationCode row for the email. On success, returns a ' +
      'short-lived JWT (`signupToken` if no account exists, `loginToken` ' +
      'if one does) that the frontend hands to /auth/signup or ' +
      '/auth/login respectively. The `kind` discriminator tells the SPA ' +
      'which screen to route to next.',
  })
  @ApiResponse({
    status: 200,
    description: 'Code accepted; short-lived JWT returned',
    type: EmailOtpVerifyResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Code rejected. Body: `{ code: "INVALID_OTP" | "OTP_EXPIRED" | ' +
      '"OTP_LOCKED", attemptsLeft?: number, lockedUntil?: ISO8601 }`. ' +
      '`INVALID_OTP` covers both wrong-code and no-active-code-found ' +
      '(deliberately collapsed to preserve anti-enumeration).',
  })
  async verifyEmailOtp(
    @Body() dto: EmailOtpVerifyDto,
  ): Promise<EmailOtpVerifyResponseDto> {
    return this.authService.verifyEmailOtp({
      email: dto.email,
      code: dto.code,
    });
  }

  @Post('email-otp/resend')
  // Same throttle as the rest of the onboarding card endpoints.
  // EmailOtpService applies its own 30s per-email cooldown + 60s post-
  // 5-failures lock as the inner gate, so this throttle is per-IP
  // denial-of-wallet protection.
  //
  // Cross-email amplification analysis: a single IP rotating across 30
  // distinct emails/min triggers ~30 bcrypt.hash calls/min (each new
  // email skips the per-email cooldown because cooldown is keyed on
  // email, not IP). At bcrypt cost 10 (~60ms/hash) that's ~1.8s of CPU
  // per IP per minute. Bounded and acceptable at the project's
  // ~100-concurrent scale target; revisit if a botnet-style attack ever
  // shows up in logs.
  @UseGuards(ThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 30 },
    sustained: { ttl: seconds(15 * 60), limit: 120 },
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Resend a 6-digit email-OTP code',
    description:
      'Re-issues an OTP for the supplied email. Returns 204 regardless ' +
      'of email existence, cooldown state, or row-lock state — this is ' +
      'the constant-time anti-enumeration property; the frontend manages ' +
      'its own 30s resend-button cooldown timer client-side. If the ' +
      'EmailOtpService cooldown is still active or the row is locked, ' +
      'no new email is sent (silently); the user keeps using the prior ' +
      'code or sees the existing lock banner until the lock window passes.',
  })
  @ApiResponse({
    status: 204,
    description: 'Acknowledged — actual send (if any) happens fire-and-forget',
  })
  async resendEmailOtp(
    @Body() dto: EmailOtpResendDto,
    @Request() req: FastifyRequest,
  ): Promise<void> {
    await this.authService.resendEmailOtp({
      email: dto.email,
      captchaToken: dto.captchaToken,
      remoteIp: req.ip,
    });
  }

  @Post('signup')
  // Replaces the legacy POST /users/signup (deleted in Phase 8). The
  // signup token (issued by /auth/email-otp/verify) is the proof of
  // email control that makes the endpoint safe to expose publicly —
  // without it, anyone could create accounts at arbitrary emails.
  // Throttle is tighter than the /email-otp/* endpoints because a real
  // human only signs up once: 5/min covers retry-on-mistyped-password
  // without giving a bot a useful budget.
  @UseGuards(ThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 5 },
    sustained: { ttl: seconds(15 * 60), limit: 20 },
  })
  @ApiOperation({
    summary: 'Create a new user account (onboarding flow)',
    description:
      'Consumes the short-lived signupToken from /auth/email-otp/verify, ' +
      'creates the User + default UserSettings + default Portfolio + ' +
      'zero Balance rows, mints the trusted-device cookie, and returns ' +
      'a session JWT. The caller is signed in immediately on success.',
  })
  @ApiResponse({
    status: 201,
    description: 'Account created and signed in',
    type: AuthResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Signup token invalid / expired / wrong audience / email mismatch ' +
      '(`code: "INVALID_SIGNUP_TOKEN" | "SIGNUP_TOKEN_EMAIL_MISMATCH"`).',
  })
  @ApiResponse({
    status: 409,
    description: 'An account with this email already exists',
  })
  async signup(
    @Body() dto: SignupDto,
    @Request() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponseDto> {
    const { auth, trustedDeviceCookie } = await this.authService.signup({
      email: dto.email,
      password: dto.password,
      signupToken: dto.signupToken,
      timezone: dto.timezone,
      userAgent: this.extractCappedUserAgent(req),
    });
    this.writeTrustedDeviceCookie(reply, trustedDeviceCookie);
    return auth;
  }

  @Post('google/link')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ short: { ttl: seconds(60), limit: 5 } })
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Link a Google account to the current user',
    description:
      'Verifies the Google ID token and links the Google identity to the authenticated user. ' +
      'Fails with 409 if the Google account is already linked to a different user, or if ' +
      'this user already has a Google identity linked.',
  })
  @ApiResponse({ status: 204, description: 'Linked' })
  @ApiResponse({ status: 401, description: 'Invalid Google ID token' })
  @ApiResponse({
    status: 409,
    description: 'Conflict — already linked elsewhere',
  })
  async googleLink(
    @Request() req: AuthenticatedRequest,
    @Body() dto: GoogleLoginDto,
  ): Promise<void> {
    await this.googleAuthService.linkToUser(req.user.id, dto.idToken);
  }

  @Delete('google/link')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ short: { ttl: seconds(60), limit: 5 } })
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Unlink the Google account from the current user',
    description:
      'Removes the Google identity from the user. Refuses with 400 if the user has no ' +
      'password and no other identity (would lock them out).',
  })
  @ApiResponse({ status: 204, description: 'Unlinked' })
  @ApiResponse({
    status: 400,
    description:
      'No Google identity linked, or unlinking would lock the user out',
  })
  async googleUnlink(@Request() req: AuthenticatedRequest): Promise<void> {
    await this.googleAuthService.unlinkFromUser(req.user.id);
  }

  @Get('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get user profile',
    description:
      'Get authenticated user profile information, including whether the user has a ' +
      'local password set and the list of linked external identity providers.',
  })
  @ApiResponse({
    status: 200,
    description: 'User profile retrieved successfully',
    type: ProfileResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async getProfile(
    @Request() req: AuthenticatedRequest,
  ): Promise<ProfileResponseDto> {
    return this.authService.getProfile(req.user);
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ short: { ttl: seconds(60), limit: 5 } })
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Change or set password',
    description:
      'Authenticated password change. When the user already has a password, requires ' +
      'the current password and a new one matching the strength policy. When the user ' +
      'has no password yet (e.g. signed up via Google), sets the initial password and ' +
      'does not require currentPassword.',
  })
  @ApiResponse({ status: 204, description: 'Password changed' })
  @ApiResponse({ status: 400, description: 'New password reused or invalid' })
  @ApiResponse({ status: 401, description: 'Current password incorrect' })
  async changePassword(
    @Request() req: AuthenticatedRequest,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.passwordResetService.changePassword(
      req.user.id,
      dto.currentPassword,
      dto.newPassword,
      dto.idToken,
      req.ip,
    );
  }

  @Post('sign-out-other-sessions')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  // Low cap: this is a deliberate user action and should never be invoked in
  // a loop. 5/min and 20/15min per IP protects against an accidental retry
  // storm without getting in the way of legitimate use.
  @Throttle({
    short: { ttl: seconds(60), limit: 5 },
    sustained: { ttl: seconds(15 * 60), limit: 20 },
  })
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Sign out all other sessions',
    description:
      'Revokes every JWT issued before "now" for the acting user (other live sessions are invalidated on their next request) and returns a fresh JWT for the calling session so it stays signed in. Requires the current password as a sensitive-action gate. ' +
      'The endpoint is NOT idempotent: each successful call bumps the watermark again and mints a new JWT — a second call within seconds invalidates the token returned by the first. ' +
      'The web client MUST atomically replace its stored token with the one returned in the response and MUST NOT auto-retry on a network blip.',
  })
  @ApiResponse({
    status: 200,
    description: 'Other sessions revoked; fresh token returned',
    type: AuthResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid token or current password incorrect',
  })
  async signOutOtherSessions(
    @Request() req: AuthenticatedRequest,
    @Body() dto: SignOutOtherSessionsDto,
  ): Promise<AuthResponseDto> {
    return this.authService.signOutOtherSessions(
      req.user.id,
      dto.currentPassword,
      dto.idToken,
      req.ip,
    );
  }

  @Post('refresh')
  // UserThrottlerGuard keys on req.user.id, so it MUST come after
  // JwtAuthGuard. BOTH registered windows are set here on purpose: the guard
  // applies every registered throttler, and a window left out keeps its
  // global default (`sustained` = 5 per 15 min), which a user reloading a
  // few pages would hit. The web app refreshes once per page load and then
  // about once a day, so these limits are far above normal use.
  @UseGuards(JwtAuthGuard, UserThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 20 },
    sustained: { ttl: seconds(15 * 60), limit: 60 },
  })
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Refresh the session token (sliding session)',
    description:
      'Swaps a still-valid session JWT for a fresh one with a new expiry ' +
      '(`JWT_EXPIRATION`, default 30d). The old token is NOT revoked; it ' +
      'simply expires on its own. A token that was revoked (sign out other ' +
      'sessions, password change, admin force sign-out) or has expired gets ' +
      '401, so it cannot be refreshed. See ADR-34 amendment.',
  })
  @ApiResponse({
    status: 200,
    description: 'Fresh token returned',
    type: AuthResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid, expired or revoked token',
  })
  refresh(@Request() req: AuthenticatedRequest): AuthResponseDto {
    // Same extractor JwtStrategy uses, so this is the token the guard just
    // verified. It is always present here: the guard 401s without one.
    const token = ExtractJwt.fromAuthHeaderAsBearerToken()(req) ?? '';
    return this.authService.refreshSession(req.user, token);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ short: { ttl: seconds(60), limit: 30 } })
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Sign out of the current session',
    description:
      'Ends the SPA-side session (caller drops its JWT). **Does NOT** ' +
      'clear the `r_tj_td` cookie or revoke the trusted-device DB row — ' +
      'matches industry-norm behaviour (Google, Microsoft, Apple, GitHub) ' +
      "where logging out doesn't un-trust the device. Next sign-in on " +
      'this browser goes straight to the password screen. For the ' +
      '"forget this device" / "I lost my laptop" UX, use ' +
      '`/auth/sign-out-other-sessions` (revokes all trust) or password ' +
      'reset (also revokes all trust).',
  })
  @ApiResponse({ status: 204, description: 'Signed out' })
  async logout(@Request() req: AuthenticatedRequest): Promise<void> {
    // No cookie clear, no DB revoke. The service method exists for
    // the audit-log entry and as a hook for future extension (e.g.
    // session-ended event for analytics).
    await this.authService.logout(req.user.id);
  }

  @Post('forgot-password')
  // Tight: stop email-bombing + enumeration sweeps. 3/min and 5/15min per IP.
  @UseGuards(ThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 3 },
    sustained: { ttl: seconds(15 * 60), limit: 5 },
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Request password reset',
    description:
      'Sends a single-use reset link to the email if it belongs to a registered user. Always returns 204 to avoid leaking account existence.',
  })
  @ApiResponse({ status: 204, description: 'Request accepted' })
  async forgotPassword(
    @Request() req: FastifyRequest,
    @Body() dto: ForgotPasswordDto,
  ): Promise<void> {
    await this.passwordResetService.requestReset(dto.email, req.ip);
  }

  @Post('reset-password')
  // Tight: blocks token brute-force (token is 256-bit so impossible at
  // this rate, but defense in depth). 10/min and 20/15min per IP.
  @UseGuards(ThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 10 },
    sustained: { ttl: seconds(15 * 60), limit: 20 },
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Consume a password-reset token',
    description:
      'Sets a new password using the single-use token issued by /auth/forgot-password.',
  })
  @ApiResponse({ status: 204, description: 'Password updated' })
  @ApiResponse({ status: 401, description: 'Invalid or expired token' })
  @ApiResponse({
    status: 400,
    description:
      'New password equals the current one (`code: "PASSWORD_REUSE"`), or fails the password rules',
  })
  async resetPassword(
    @Request() req: FastifyRequest,
    @Body() dto: ResetPasswordDto,
  ): Promise<void> {
    await this.passwordResetService.resetPassword(
      dto.token,
      dto.newPassword,
      req.ip,
    );
  }

  /**
   * Extract the User-Agent header from a Fastify request and cap its
   * length at 512 chars. Used by every endpoint that mints a
   * TrustedDevice row (signup / login / googleLogin) — the cap defends
   * against malicious clients submitting multi-MB UAs to bloat the
   * Postgres `text` column. 512 is well past every legitimate browser
   * UA's length. Untrusted — never used in auth decisions, display
   * hint only.
   */
  private extractCappedUserAgent(req: FastifyRequest): string | null {
    const uaHeader = req.headers['user-agent'] as string | string[] | undefined;
    const raw: string | null = Array.isArray(uaHeader)
      ? (uaHeader[0] ?? null)
      : (uaHeader ?? null);
    return raw !== null ? raw.slice(0, 512) : null;
  }

  /**
   * Write the trusted-device cookie on the response. Shared between
   * signup / login / googleLogin so the cookie-options shape (Secure
   * in prod, SameSite=Lax, signed:false, …) stays uniform — drift
   * across these would make some sessions silently un-readable by the
   * email-status reader.
   */
  private writeTrustedDeviceCookie(reply: FastifyReply, value: string): void {
    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    reply.setCookie(
      TRUSTED_DEVICE_COOKIE,
      value,
      trustedDeviceCookieOptions(isProd),
    );
  }

  /**
   * Clear the trusted-device cookie on the response. Used by /auth/logout.
   * The path + sameSite + secure attributes MUST match the original
   * Set-Cookie attributes for browsers to honour the deletion — kept in
   * sync with `writeTrustedDeviceCookie` by deriving from the same
   * `trustedDeviceCookieOptions` helper (Fastify's `clearCookie` only
   * needs the matching key-attributes; maxAge is irrelevant on delete).
   */
  private clearTrustedDeviceCookie(reply: FastifyReply): void {
    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    const opts = trustedDeviceCookieOptions(isProd);
    reply.clearCookie(TRUSTED_DEVICE_COOKIE, {
      path: opts.path,
      httpOnly: opts.httpOnly,
      secure: opts.secure,
      sameSite: opts.sameSite,
    });
  }
}
