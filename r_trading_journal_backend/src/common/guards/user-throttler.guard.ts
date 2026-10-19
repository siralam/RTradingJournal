import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { FastifyRequest } from 'fastify';
import type { User } from '@prisma/client';

/**
 * ThrottlerGuard keyed on the authenticated user instead of the client IP.
 *
 * The stock guard's `getTracker` returns `req.ip`, which is wrong for a
 * per-account budget in two ways:
 *
 *  1. Once a reverse proxy fronts the API and `TRUST_PROXY` is unset (the
 *     default — ADR-58 keeps it off because X-Forwarded-For is
 *     attacker-controlled without a proxy), every request carries the PROXY's
 *     address. A "5 per user per hour" limit silently becomes 5 per hour for
 *     the entire user base.
 *  2. Even with the header trusted, everyone behind one office/campus NAT
 *     shares a single budget.
 *
 * Use it only on routes that also carry `JwtAuthGuard`, and list it AFTER that
 * guard so `req.user` is populated by the time this runs. The `?? req.ip`
 * fallback is a safety net for an unauthenticated route, not a supported
 * configuration: it degrades to the stock per-IP behaviour rather than
 * throwing, but it also means a mis-ordered guard list silently loses the
 * per-user property — hence the spec that pins the tracker.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: FastifyRequest): Promise<string> {
    const { user } = req as FastifyRequest & { user?: User };
    return Promise.resolve(user?.id ?? req.ip);
  }
}
