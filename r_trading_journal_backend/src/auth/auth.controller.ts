import {
  Controller,
  Post,
  Body,
  UnauthorizedException,
  Get,
  HttpCode,
  HttpStatus,
  UseGuards,
  Request,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard, seconds } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { LoginDto } from './dto/login.dto';
import { AuthResponseDto } from './dto/auth-response.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SignOutOtherSessionsDto } from './dto/sign-out-other-sessions.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import type { FastifyRequest } from 'fastify';
import { UserResponseDto } from '../users/dto/user-response.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private passwordResetService: PasswordResetService,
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
    description: 'Invalid credentials',
  })
  async login(@Body() loginDto: LoginDto): Promise<AuthResponseDto> {
    const user = await this.authService.validateUser(
      loginDto.email,
      loginDto.password,
    );

    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    return this.authService.login(user);
  }

  @Get('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get user profile',
    description: 'Get authenticated user profile information',
  })
  @ApiResponse({
    status: 200,
    description: 'User profile retrieved successfully',
    type: UserResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  getProfile(@Request() req: AuthenticatedRequest) {
    return {
      id: req.user.id,
      email: req.user.email,
      name: req.user.name,
      createdAt: req.user.createdAt,
      updatedAt: req.user.updatedAt,
    };
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ short: { ttl: seconds(60), limit: 5 } })
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Change password',
    description:
      'Authenticated password change. Requires the current password and a new password matching the strength policy.',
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
      req.ip,
    );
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
}
