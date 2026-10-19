import { ThrottlerGuard } from '@nestjs/throttler';
import type { FastifyRequest } from 'fastify';
import { UserThrottlerGuard } from './user-throttler.guard';

/**
 * The tracker is the whole point of this guard, and it is invisible at the
 * call site — a route that looks correctly decorated still degrades to a
 * shared per-IP budget if this regresses. Hence a test that pins it directly.
 */
describe('UserThrottlerGuard', () => {
  // getTracker is protected; the subclass exposes it for the assertions below.
  class Probe extends UserThrottlerGuard {
    public track(req: FastifyRequest): Promise<string> {
      return this.getTracker(req);
    }
  }
  const guard = Object.create(Probe.prototype) as Probe;

  function request(over: Record<string, unknown>): FastifyRequest {
    return { ip: '203.0.113.7', ...over } as unknown as FastifyRequest;
  }

  it('keys on the authenticated user, not the client IP', async () => {
    await expect(
      guard.track(request({ user: { id: 'user-1' } })),
    ).resolves.toBe('user-1');
  });

  it('gives two users behind one IP independent budgets', async () => {
    const a = await guard.track(request({ user: { id: 'user-1' } }));
    const b = await guard.track(request({ user: { id: 'user-2' } }));
    expect(a).not.toBe(b);
  });

  it('gives one user two budgets from two IPs — the budget follows the account', async () => {
    const home = await guard.track(
      request({ ip: '198.51.100.1', user: { id: 'user-1' } }),
    );
    const office = await guard.track(
      request({ ip: '203.0.113.9', user: { id: 'user-1' } }),
    );
    expect(home).toBe(office);
  });

  it('falls back to the IP when no user is attached', async () => {
    // Only reachable if the guard is used without JwtAuthGuard, or listed
    // before it. That is a misconfiguration, but degrading to the stock
    // per-IP behaviour beats throwing on a live request.
    await expect(guard.track(request({}))).resolves.toBe('203.0.113.7');
  });

  it('is a ThrottlerGuard, so @Throttle metadata still applies', () => {
    expect(guard).toBeInstanceOf(ThrottlerGuard);
  });
});
