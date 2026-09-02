import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RoadmapController } from './roadmap.controller';
import type { RoadmapService } from './roadmap.service';

describe('RoadmapController', () => {
  it('is protected class-level by JwtAuthGuard', () => {
    const guards = (Reflect.getMetadata('__guards__', RoadmapController) ??
      []) as unknown[];
    expect(guards).toContain(JwtAuthGuard);
  });

  /**
   * The load-bearing check, not a formality.
   *
   * Every roadmap MUTATION lives on AdminController, which is guarded by
   * AdminGuard. This controller is guarded only by JwtAuthGuard, so any write
   * added here would be reachable by every signed-in user. Asserting the
   * handler set makes that mistake fail a test instead of merely
   * contradicting the comment at the top of the controller.
   */
  it('exposes exactly one handler, and it is a read', () => {
    const proto = RoadmapController.prototype as unknown as Record<
      string,
      unknown
    >;
    const handlers = Object.getOwnPropertyNames(proto).filter(
      (name) => name !== 'constructor',
    );
    expect(handlers).toEqual(['getRoadmap']);

    const method: unknown = Reflect.getMetadata(
      'method',
      proto.getRoadmap as object,
    );
    expect(method).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata('path', proto.getRoadmap as object)).toBe('/');
  });

  it('delegates to the service without reshaping the result', async () => {
    const items = [{ id: 'a' }];
    const getPublishedItems = jest.fn().mockResolvedValue(items);
    const service = { getPublishedItems } as unknown as RoadmapService;

    const controller = new RoadmapController(service);

    await expect(controller.getRoadmap()).resolves.toBe(items);
    expect(getPublishedItems).toHaveBeenCalledTimes(1);
  });
});
