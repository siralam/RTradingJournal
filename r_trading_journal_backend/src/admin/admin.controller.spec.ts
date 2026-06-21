import 'reflect-metadata';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { AdminController } from './admin.controller';

describe('AdminController guards', () => {
  it('is protected class-level by JwtAuthGuard then AdminGuard', () => {
    const guards = (Reflect.getMetadata('__guards__', AdminController) ??
      []) as unknown[];
    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(AdminGuard);
    // Order matters: JwtAuthGuard must run first so AdminGuard can read req.user.
    expect(guards.indexOf(JwtAuthGuard)).toBeLessThan(
      guards.indexOf(AdminGuard),
    );
  });
});
