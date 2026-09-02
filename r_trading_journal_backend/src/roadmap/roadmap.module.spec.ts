import 'reflect-metadata';
import { AppModule } from '../app.module';
import { RoadmapController } from './roadmap.controller';
import { RoadmapModule } from './roadmap.module';

/**
 * `roadmap.controller.spec.ts` pins the handler set of ONE class. That is not
 * the guarantee the docs state — "no roadmap write is reachable without
 * AdminGuard" is a claim about this module's whole route surface, and a second
 * controller registered here would satisfy the class-level check while
 * breaking it.
 *
 * These two assertions close that gap and cover the AppModule wiring, which
 * nothing else touches: deleting the registration would otherwise leave every
 * test green while the endpoint 404s.
 */
describe('RoadmapModule route surface', () => {
  function controllersOf(module: unknown): unknown[] {
    return (Reflect.getMetadata('controllers', module as object) ??
      []) as unknown[];
  }

  it('registers exactly one controller — the read-only one', () => {
    expect(controllersOf(RoadmapModule)).toEqual([RoadmapController]);
  });

  it('is registered in AppModule, so the route actually exists', () => {
    const imports = (Reflect.getMetadata('imports', AppModule) ??
      []) as unknown[];
    expect(imports).toContain(RoadmapModule);
  });
});
