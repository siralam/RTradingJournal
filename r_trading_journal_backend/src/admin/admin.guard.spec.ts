import { ExecutionContext, NotFoundException } from '@nestjs/common';
import { AdminGuard } from './admin.guard';
import { EntitlementsService } from '../entitlements/entitlements.service';

function contextForUser(user: { id: string } | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function build(isAdmin: boolean) {
  const hasAdminAccess = jest.fn().mockResolvedValue(isAdmin);
  const entitlements = { hasAdminAccess } as unknown as EntitlementsService;
  return { guard: new AdminGuard(entitlements), hasAdminAccess };
}

describe('AdminGuard', () => {
  it('allows a user with access.admin', async () => {
    const { guard } = build(true);
    await expect(guard.canActivate(contextForUser({ id: 'u1' }))).resolves.toBe(
      true,
    );
  });

  it('rejects a non-admin with 404 (not 403 — security through obscurity)', async () => {
    const { guard } = build(false);
    await expect(
      guard.canActivate(contextForUser({ id: 'u1' })),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects when there is no authenticated user', async () => {
    const { guard, hasAdminAccess } = build(true);
    await expect(
      guard.canActivate(contextForUser(undefined)),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(hasAdminAccess).not.toHaveBeenCalled();
  });
});
