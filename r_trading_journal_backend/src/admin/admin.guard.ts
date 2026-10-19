import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { EntitlementsService } from '../entitlements/entitlements.service';

/**
 * Allows the request only when the authenticated user holds the `access.admin`
 * entitlement (DECISIONS.md ADR-44). Must be applied AFTER JwtAuthGuard so
 * `req.user` is populated. A non-admin gets a 404 (not 403) — the repo's
 * security-through-obscurity convention hides the admin surface entirely.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly entitlements: EntitlementsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userId = req.user?.id;
    if (!userId) throw new NotFoundException();
    const isAdmin = await this.entitlements.hasAdminAccess(userId);
    if (!isAdmin) throw new NotFoundException();
    return true;
  }
}
