import { Module } from '@nestjs/common';
import { TrustedDeviceService } from './trusted-device.service';

/**
 * Module wrapper for the trusted-device cookie subsystem. Provides
 * `TrustedDeviceService` so later auth phases (email-status orchestrator,
 * extended /auth/login, Google sign-in) can inject it without each having
 * to depend on PrismaService directly.
 *
 * No controllers — the cookie wire format lives in the auth controller(s)
 * that mint/clear it; this module owns only the service layer.
 */
@Module({
  providers: [TrustedDeviceService],
  exports: [TrustedDeviceService],
})
export class TrustedDeviceModule {}
